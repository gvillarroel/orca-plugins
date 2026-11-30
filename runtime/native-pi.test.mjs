import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { openManager } from './manager.mjs';
import { startService } from './server.mjs';

const execute = promisify(execFile);
const here = fileURLToPath(new URL('.', import.meta.url));

test('native journal accepts and settles exactly once across service restarts', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'native-pi-ledger-'));
  let m = await openManager({ dataDir, env: {} });
  t.after(async () => { await m.close(); await rm(dataDir, { recursive: true, force: true }); });
  await m.create({ id: 'buyer', name: 'Buyer', model: 'pi' });
  const input = { id: 'buyer', sessionId: 'a', entryId: 'b', text: 'hello', scriptable: true };
  assert.equal((await m.native.begin(input)).status, 'route');
  assert.equal((await m.native.begin(input)).status, 'route');
  assert.equal((await m.chat(input)).busy, true);
  await assert.rejects(m.native.begin({ ...input, text: 'different' }), /different/);
  await assert.rejects(m.native.begin({ ...input, sessionId: 'other' }), /current Pi turn/);
  await assert.rejects(m.delete({ id: input.id, requestId: 'remove' }), /current turn/);
  await m.close();
  m = await openManager({ dataDir, env: {} });
  assert.deepEqual(await m.native.pending(input), { entryId: 'b' });
  assert.deepEqual(await m.native.pending({ ...input, sessionId: 'other' }), { entryId: null });
  const final = { ...input, text: '42', model: 'fiction', provider: 'custom' };
  assert.deepEqual(await m.native.finish(final), { saved: true });
  assert.deepEqual(await m.native.finish(final), { saved: true });
  assert.deepEqual(await m.native.begin(input), { status: 'saved', text: '42' });
  assert.deepEqual((await m.chat(input)).messages, [{ role: 'user', text: 'hello' }, { role: 'assistant', text: '42' }]);
  assert.deepEqual(await m.delete({ id: input.id, requestId: 'remove' }), { id: input.id, deleted: true });
  await assert.rejects(m.native.begin(input), /not found/i);
});

test('an active Pi turn blocks script promotion and an abandoned lease allows another session', async t => {
  let advance = 0;
  const dataDir = await mkdtemp(join(tmpdir(), 'native-pi-lease-'));
  const m = await openManager({ dataDir, env: {}, now: () => Date.now() + advance });
  t.after(async () => { await m.close(); await rm(dataDir, { recursive: true, force: true }); });
  const id = 'controller';
  await m.create({ id, name: 'Controller', model: 'pi' });
  const change = { id, requestId: 'change', builderModel: 'demo', requirement: 'When I say "ping", reply "pong"' };
  await m.evolution.propose(change);
  for (let retry = 0; retry < 100 && !(await m.evolution.get({ id })).proposal; retry++) {
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  const active = { id, sessionId: 'original', entryId: 'leaf1', text: 'Wait.' };
  await m.native.begin(active);
  await assert.rejects(m.evolution.apply({ ...change, baseRevision: 1 }), /current conversation turn/);
  await assert.rejects(m.update({ id, model: 'demo' }), /current reply/);
  advance += 31 * 60 * 1000;
  const replacement = { id, sessionId: 'another', entryId: 'leaf2', text: 'Continue.' };
  assert.equal((await m.native.begin(replacement)).status, 'retry');
  assert.equal((await m.native.begin(replacement)).status, 'route');
  assert.deepEqual(await m.native.finish({ ...active, text: '', failed: true }), { saved: true });
  await m.native.finish({ ...replacement, text: '', failed: true });
  assert.equal((await m.evolution.apply({ ...change, baseRevision: 1 })).revision, 2);
  await assert.rejects(m.native.begin(active), /interrupted/);
});

function cli() {
  for (const folder of (process.env.PATH || '').split(delimiter)) {
    const name = process.platform === 'win32' ? 'pi.exe' : 'pi';
    if (existsSync(join(folder, name))) return { bin: join(folder, name), args: [] };
    const js = join(folder, 'node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js');
    if (process.platform === 'win32' && existsSync(join(folder, 'pi.cmd')) && existsSync(js)) {
      return { bin: process.execPath, args: [js] };
    }
  }
}

test('Pi CLI uses its configured provider, workspace tool and instructions; resumes the same native session', {
  skip: !cli() && 'Pi CLI is not installed', timeout: 60000,
}, async t => {
  const sandbox = await mkdtemp(join(tmpdir(), 'pi-durable-native-cli-'));
  const agent = join(sandbox, 'agent');
  const project = join(sandbox, 'project');
  const dataDir = join(sandbox, '.pi-durable-orca');
  await mkdir(join(agent, 'extensions'), { recursive: true });
  await mkdir(join(agent, 'skills/night-shift'), { recursive: true });
  await writeFile(join(agent, 'skills/night-shift/SKILL.md'),
    '---\nname: night-shift\ndescription: Read the fictional shift instructions.\n---\nNight protocol: ORBIT-427.\n');
  await mkdir(project);
  await writeFile(join(project, 'AGENTS.md'), 'Workspace codename: WILLOW-44.');
  await writeFile(join(agent, 'extensions', 'fixture.js'), `export default function(pi) {
    pi.registerTool({ name: 'station_code', label: 'Station code', description: 'Read the local station code.',
      parameters: {type:'object',properties:{}}, async execute(_call, _args, signal, _update, ctx) {
        const aux = await ctx.modelRegistry.streamSimple(ctx.model, {
          messages: [{role:'user',content:'Auxiliary verification of the station channel.',timestamp:Date.now()}],
        }, {signal}).result();
        if (aux.stopReason === 'error') throw new Error(aux.errorMessage);
        return {content:[{type:'text',text:'DELTA-71'}],details:{}};
      } });
  }`);
  const bodies = [];
  const upstream = createServer(async (req, res) => {
    let raw = '';
    for await (const part of req) raw += part;
    const body = JSON.parse(raw); bodies.push(body);
    const tool = body.tools?.some(t => t.function.name === 'station_code');
    const afterTool = body.messages.at(-1).role === 'tool';
    const first = bodies.length === 1;
    const delta = first && tool ? { role: 'assistant', tool_calls: [{ index: 0, id: 'call_1', type: 'function',
      function: { name: 'station_code', arguments: '{}' } }] } :
      { role: 'assistant', content: afterTool ? 'Received ' + body.messages.at(-1).content : 'Resumed.' };
    const chunks = [[delta, null], [{}, first && tool ? 'tool_calls' : 'stop']].map(([delta, finish_reason]) =>
      'data: ' + JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', created: 1, model: 'fiction',
        choices: [{ index: 0, delta, finish_reason }] }) + '\n\n');
    res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.end(chunks.join('') + 'data: [DONE]\n\n');
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  let service = await startService({ dataDir, port: 0 });
  t.after(async () => {
    await service.close(); await new Promise(resolve => upstream.close(resolve));
    await rm(sandbox, { recursive: true, force: true });
  });
  await writeFile(join(agent, 'models.json'), JSON.stringify({ providers: { 'fixture': {
    api: 'openai-completions', apiKey: 'fixture-local-only', baseUrl: 'http://127.0.0.1:' + upstream.address().port + '/v1',
    models: [{ id: 'fiction', name: 'Fiction', input: ['text', 'image'], contextWindow: 64000, maxTokens: 2048 }],
  } } }));
  await writeFile(join(agent, 'settings.json'), JSON.stringify({ defaultProvider: 'fixture', defaultModel: 'fiction' }));
  async function call(op, params) {
    const { port, token } = JSON.parse(await readFile(join(dataDir, 'connection.json'), 'utf8'));
    const result = await fetch('http://127.0.0.1:' + port + '/' + op, { method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify(params) });
    return result.json();
  }
  const id = 'dispatch';
  const instructions = 'You operate the fictional North station.';
  await call('agents.create', { id, name: 'Dispatch', model: 'pi', instructions });
  const extension = resolve(here, '../integrations/pi-durable-provider/index.js');
  const bin = cli();
  async function ask(message, extra = [], session = 'native.jsonl') {
    const command = execute(bin.bin, [...bin.args, '--print', '--session', join(project, session),
      '--extension', extension, ...extra, message], { windowsHide: true, cwd: project, timeout: 20000,
      env: { ...process.env, USERPROFILE: sandbox, HOME: sandbox, PI_CODING_AGENT_DIR: agent,
        PI_CODING_AGENT_SESSION_DIR: join(sandbox, 'sessions'), ORCA_PI_DURABLE_AUTHOR: '', NO_COLOR: '1' } });
    command.child.stdin.end();
    return (await command).stdout;
  }
  assert.match(await ask('What is the station code?', ['--model', 'pi-durable/' + id]), /DELTA-71/);
  assert.equal(bodies.length, 3);
  assert.match(JSON.stringify(bodies[1].messages), /Auxiliary verification/);
  assert.match(JSON.stringify(bodies[0].messages), /WILLOW-44/);
  assert.match(JSON.stringify(bodies[0].messages), /fictional North station/);
  assert.equal((await call('chat.read', { id })).messages.length, 2);
  await service.close();
  service = await startService({ dataDir, port: 0 });
  assert.match(await ask('Continue the handover.'), /Resumed/);
  assert.equal((await call('chat.read', { id })).messages.length, 4);
  assert.match(JSON.stringify(bodies.at(-1).messages), /DELTA-71/);
  assert.match(await ask('/skill:night-shift'), /Resumed/);
  assert.match(JSON.stringify(bodies.at(-1).messages), /ORBIT-427/);
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFElEQVR4nGP8EGXDgA0wYRUdtBIANW8BlsCsW40AAAAASUVORK5CYII=';
  const sample = join(project, 'pixel.png');
  await writeFile(sample, Buffer.from(png, 'base64'));
  assert.match(await ask('Inspect the fictional camera image.', ['@' + sample]), /Resumed/);
  assert.match(JSON.stringify(bodies.at(-1).messages), /data:image\/png;base64,/);
  assert.match((await call('chat.read', { id })).messages.at(-2).text, /\[Image\]/);
  await call('evolution.propose', { id, builderModel: 'demo', requirement: 'When I say "ping", reply "pong"',
    requestId: 'teach-ping' });
  let proposal;
  for (let retry = 0; retry < 100 && !proposal; retry++) {
    const state = await call('evolution.get', { id });
    assert.notEqual(state.job?.status, 'failed', state.job?.error);
    proposal = state.proposal;
    if (!proposal) await new Promise(resolve => setTimeout(resolve, 30));
  }
  assert.ok(proposal);
  await call('evolution.apply', { id, requestId: 'teach-ping', baseRevision: proposal.baseRevision });
  const before = bodies.length;
  assert.match(await ask('ping'), /pong/);
  assert.equal(bodies.length, before);
  assert.equal((await call('chat.read', { id })).messages.at(-1).text, 'pong');
  const applied = await call('evolution.get', { id });
  const rollback = await call('evolution.rollback', { id, revision: applied.revision });
  assert.equal(rollback.revision, 3);
  assert.match(await ask('ping'), /Resumed/);
  assert.equal(bodies.length, before + 1);
  assert.match(await ask('Recall the last shift.', ['--model', 'pi-durable/' + id], 'fresh.jsonl'), /Resumed/);
  assert.match(JSON.stringify(bodies.at(-1).messages), /Recent conversation with this agent/);
  assert.match(JSON.stringify(bodies.at(-1).messages), /DELTA-71/);
  await call('agents.delete', { id, requestId: 'retire-dispatch' });
  await assert.rejects(ask('Send this after retirement.'), /unavailable|not found|no longer/i);
  assert.equal(bodies.length, before + 2);
});
