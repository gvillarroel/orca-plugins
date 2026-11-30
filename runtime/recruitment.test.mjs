import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { resolvePiCommand } from '../plugins/pi-durable/pi-command.mjs';
import { runPiAuthor } from './pi-author.mjs';
import { createRecruitment } from './recruitment.mjs';

const input = { requestId: 'release-preview', description: 'An agent that checks release notes for migration steps.' };
const profile = { name: 'Release reviewer', id: 'release-reviewer', instructions: 'Check each breaking change for migration steps.' };

async function completed(jobs) {
  const until = Date.now() + 20000;
  let result;
  do {
    result = jobs.status(input);
    if (result.status !== 'running') return result;
    await delay(25);
  } while (Date.now() < until);
  assert.fail('Profile draft did not finish.');
}

test('recruitment validates the request, deduplicates admissions and rejects unusable drafts', async t => {
  let calls = 0;
  const jobs = createRecruitment({ author: async () => { calls++; return '{"id":"../bad"}'; } });
  t.after(() => jobs.close());
  assert.throws(() => jobs.start({ ...input, description: ' ' }), { statusCode: 400 });
  assert.throws(() => jobs.status(input), { statusCode: 404 });
  assert.deepEqual(jobs.start(input), { status: 'running' });
  assert.deepEqual(jobs.start(input), { status: 'running' });
  assert.throws(() => jobs.start({ ...input, description: 'Different profile' }), { statusCode: 409 });
  const result = await completed(jobs);
  assert.equal(result.status, 'failed');
  assert.match(result.error, /incomplete profile/);
  assert.deepEqual(jobs.start(input), result);
  assert.equal(calls, 1);
});

test('the installed Pi CLI drafts a profile using its own configured provider and model', { timeout: 30000 }, async t => {
  const executable = await resolvePiCommand().catch(() => null);
  if (!executable || spawnSync(executable.command, [...executable.prefix, '--version'], { windowsHide: true, timeout: 8000 }).status !== 0) {
    return t.skip('Install Pi Coding Agent to exercise the real print-mode CLI.');
  }
  const dir = await mkdtemp(join(tmpdir(), 'orca-recruit-'));
  const agentDir = join(dir, 'pi');
  await mkdir(agentDir);
  const requests = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push(JSON.parse(Buffer.concat(chunks)));
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const event = (delta, finish_reason) => 'data: ' + JSON.stringify({ id: 'chatcmpl-example',
      object: 'chat.completion.chunk', model: 'fixture-model', choices: [{ index: 0, delta, finish_reason }] }) + '\n\n';
    res.end(event({ role: 'assistant', content: JSON.stringify(profile) }, null) + event({}, 'stop') + 'data: [DONE]\n\n');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });
  await writeFile(join(agentDir, 'settings.json'), JSON.stringify({ defaultProvider: 'orca-fixture', defaultModel: 'fixture-model' }));
  await writeFile(join(agentDir, 'models.json'), JSON.stringify({ providers: { 'orca-fixture': {
    baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1', api: 'openai-completions',
    apiKey: 'not-a-real-key', models: [{ id: 'fixture-model' }],
  } } }));
  await writeFile(join(dir, 'AGENTS.md'), 'PRIVATE PROJECT CONTEXT WHICH THIS RECRUITER DOES NOT NEED');
  const jobs = createRecruitment({ author: config => runPiAuthor({ ...config,
    env: { ...process.env, PI_CODING_AGENT_DIR: agentDir }, cwd: dir }) });
  t.after(() => jobs.close());
  assert.deepEqual(jobs.start(input), { status: 'running' });
  assert.deepEqual(await completed(jobs), { status: 'ready', profile });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].model, 'fixture-model');
  assert.equal(requests[0].tools?.length ?? 0, 0);
  const messages = JSON.stringify(requests[0].messages);
  assert.match(messages, /migration steps/);
  assert.ok(!messages.includes('PRIVATE PROJECT CONTEXT'));
});
