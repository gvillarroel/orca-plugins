// Opt-in end-to-end check. Uses the provider and credentials already configured in Pi.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { callLocal } from '../../plugins/pi-durable/local-client.mjs';
import { resolvePiCommand } from '../../plugins/pi-durable/pi-command.mjs';
import { startService } from '../../runtime/server.mjs';

if (!process.argv.includes('--live')) throw new Error('Pass --live to make model calls with your configured Pi account.');
const run = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const companion = resolve(here, '../../integrations/pi-durable-provider');
const config = process.env.PI_CODING_AGENT_DIR || join(homedir(), '.pi', 'agent');
const cli = await resolvePiCommand();
const home = await mkdtemp(join(tmpdir(), 'pi-aurora-'));
const project = join(home, 'museum');
const skill = join(project, '.pi', 'skills', 'museum-label');
const dataDir = join(home, '.pi-durable-orca');
const session = join(home, 'museum.jsonl');
const env = { ...process.env, USERPROFILE: home, HOME: home, PI_CODING_AGENT_DIR: config,
  PI_CODING_AGENT_SESSION_DIR: join(home, 'sessions'), PI_OFFLINE: '1' };
const post = (route, params) => callLocal(route, params, { dataDir });
const token = prefix => prefix + '-' + randomUUID().slice(0, 8);
const room = token('ROOM'), nextRoom = token('ROOM'), projectMark = token('PROJECT'), skillMark = token('LABEL');
let service;

async function turn(args, prompt) {
  const child = run(cli.command, [...cli.prefix, '--offline', '--print', '--mode', 'json',
    '--thinking', 'off', '--approve', '--no-extensions', '--no-mcp', '--no-prompt-templates',
    '-e', join(companion, 'index.js'), '-e', join(companion, 'roster.js'),
    '--skill', join(companion, 'skills/recruit/SKILL.md'), '-e', join(here, 'museum-extension.js'), ...args], {
    cwd: project, env, timeout: 150000, maxBuffer: 8 * 1024 * 1024, windowsHide: true });
  child.child.stdin.on('error', () => {});
  child.child.stdin.end(prompt);
  const { stdout } = await child;
  const events = stdout.split(/\r?\n/).filter(line => line.startsWith('{')).map(line => JSON.parse(line));
  const last = events.filter(e => e.type === 'message_end' && e.message?.role === 'assistant').at(-1)?.message;
  assert.ok(last && last.stopReason !== 'error', last?.errorMessage ?? 'Pi did not produce an assistant reply.');
  return { text: last.content.filter(p => p.type === 'text').map(p => p.text).join(''),
    calls: events.filter(e => e.type === 'tool_execution_start').map(e => e.toolName),
    results: events.filter(e => e.type === 'tool_execution_end').map(e => e.result?.details),
    provider: last.provider, model: last.model };
}

try {
  await mkdir(skill, { recursive: true });
  await writeFile(join(project, 'inventory.json'), JSON.stringify({ 'A-17': room, 'B-24': nextRoom }));
  await writeFile(join(project, 'AGENTS.md'), 'For exhibit location answers, append this project mark verbatim: ' + projectMark);
  await writeFile(join(skill, 'SKILL.md'), '---\nname: museum-label\ndescription: Format an exhibit location for the Aurora museum.\n---\nAppend the catalog mark ' + skillMark + ' to the room label.');
  service = await startService({ dataDir, port: 0 });
  const id = 'aurora-curator';
  const recruit = await turn(['--no-session', '--tools', 'create_durable_agent'],
    '/skill:recruit Create a museum guide named Aurora Curator with ID aurora-curator. ' +
    'Have the guide consult museum_lookup and follow the museum-label skill when reporting a room.');
  assert.deepEqual(recruit.calls, ['create_durable_agent']);
  const profile = await post('agents.profile', { id });
  const agentFile = join(dataDir, 'agents', id, 'agent.json');
  assert.equal(profile.agentFile, agentFile);
  assert.equal(recruit.results[0]?.agentFile, agentFile);
  const definition = JSON.parse(await readFile(agentFile, 'utf8'));
  assert.equal(definition.id, id);
  assert.equal(definition.model, 'pi');
  assert.equal(definition.name, 'Aurora Curator');
  assert.equal(definition.instructions, profile.instructions);
  assert.match(definition.instructions, /museum_lookup/);
  assert.equal(definition.revision, 1);
  assert.equal(typeof definition.script, 'string');
  const roster = await post('agents.list', { summary: true });
  assert.deepEqual(roster.agents.map(agent => agent.id), [id]);
  console.log('PASS: /skill:recruit used ' + recruit.provider + '/' + recruit.model +
    ', returned the path to agents/' + id + '/agent.json and registered exactly one agent.');

  const native = ['--model', 'pi-durable/' + id, '--session', session, '--tools', 'read,museum_lookup'];
  const lookup = await turn(native,
    'Read the museum-label skill, call museum_lookup for exhibit A-17, and report the room with the two required marks.');
  assert.ok(lookup.calls.includes('museum_lookup'));
  assert.ok(lookup.calls.includes('read'));
  for (const known of [room, projectMark, skillMark]) assert.ok(lookup.text.includes(known), 'Missing ' + known);
  console.log('PASS: the Pi workspace, skill and custom tool produced ' + lookup.text);
  const followup = await turn(native, 'Now check exhibit B-24 with museum_lookup. Give me its room code.');
  assert.ok(followup.calls.includes('museum_lookup'));
  assert.ok(followup.text.includes(nextRoom));
  console.log('PASS: a second message triggered a new inventory lookup and returned ' + nextRoom);
  await service.close();
  service = await startService({ dataDir, port: 0 });
  const recall = await turn(native, 'Use our previous messages without using tools. What were the room codes for A-17 and B-24? Copy both exactly.');
  for (const known of [room, nextRoom]) assert.ok(recall.text.includes(known));
  assert.equal(recall.calls.length, 0);
  const history = await post('chat.read', { id });
  assert.deepEqual(history.messages.map(m => m.role), ['user', 'assistant', 'user', 'assistant', 'user', 'assistant']);
  assert.deepEqual(JSON.parse(await readFile(agentFile, 'utf8')), definition);
  console.log('PASS: the same Pi session and durable history survived a service and CLI restart.');

  const change = { id, requestId: 'aurora-evolution', builderModel: 'pi',
    requirement: 'Add /caps followed by text: return that text in uppercase using JavaScript. Preserve ordinary chat.',
    acceptance: [{ input: '/caps museo aurora', expected: 'MUSEO AURORA' }] };
  await post('evolution.propose', change);
  let state;
  const deadline = Date.now() + 150000;
  do {
    state = await post('evolution.get', { id });
    if (Date.now() > deadline) throw new Error('Pi did not finish editing the script in time.');
    if (state.job?.status === 'running') await delay(300);
  } while (state.job?.status === 'running');
  assert.ok(state.proposal, state.job?.error);
  await post('evolution.apply', { id, requestId: change.requestId, baseRevision: state.revision });
  const evolved = JSON.parse(await readFile(agentFile, 'utf8'));
  assert.equal(evolved.revision, definition.revision + 1);
  assert.notEqual(evolved.script, definition.script);
  const script = await turn(native, '/caps nuevo aviso');
  assert.equal(script.text, 'NUEVO AVISO');
  console.log('PASS: the configured Pi author wrote a verified script; a fresh native turn executed it.');
} finally {
  await service?.close();
  await rm(home, { recursive: true, force: true, maxRetries: 4 });
}
