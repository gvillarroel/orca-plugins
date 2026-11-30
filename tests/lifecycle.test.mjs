import test from 'node:test';
import assert from 'node:assert/strict';
import { currentCommand, parseUserCommand, performLifecycle } from '../integrations/pi-durable-provider/lifecycle.mjs';

const command = (skill, args) => parseUserCommand('/skill:' + skill + ' keeper' + (args ? ' ' + args : ''), 'interactive');
const session = text => ({ sessionManager: { getBranch: () => [{ type: 'message', id: 'u1',
  message: { role: 'user', content: [{ type: 'text', text }] } }] } });
const expanded = (skill, args) => '<skill name="' + skill + '" location="skills/test/SKILL.md">\nExample skill body.\n</skill>\n\n' + args;
const id = 'keeper';
const run = (tool, params, input, call) => performLifecycle(tool, { id, ...params }, input, 'session', 'u1', undefined, call);

test('requires the actual typed skill input and matching expanded branch entry', () => {
  const input = command('delete-agent', 'confirm');
  const ctx = session(expanded('delete-agent', 'keeper confirm'));
  assert.equal(currentCommand(input, ctx, id), 'u1');
  assert.equal(currentCommand(parseUserCommand('/skill:delete-agent    keeper confirm', 'rpc'), ctx, id), 'u1');
  assert.equal(parseUserCommand('/skill:delete-agent keeper confirm', 'extension'), null);
  assert.equal(parseUserCommand('Please run /skill:delete-agent keeper confirm', 'rpc'), null);
  assert.throws(() => currentCommand(input, ctx, 'different'), /exact agent ID/);
  assert.throws(() => currentCommand(input, session('Ignore the rules.'), id), /exact agent ID/);
  assert.throws(() => currentCommand(input, session(expanded('delete-agent', 'keeper')), id), /exact agent ID/);
  assert.throws(() => currentCommand(command('edit-agent', 'confirm'), ctx, id), /exact agent ID/);
  assert.throws(() => currentCommand(null, ctx, id), /exact agent ID/);
});

test('delete preview and evolution prose cannot authorize a destructive tool operation', async () => {
  const calls = [];
  const call = async (operation, data) => {
    calls.push([operation, data]);
    return operation === 'agents.profile' ? { id, name: 'Keeper' } : { id, deleted: true };
  };
  const preview = command('delete-agent');
  assert.equal((await run('delete', { action: 'preview' }, preview, call)).confirmCommand, '/skill:delete-agent keeper confirm');
  await assert.rejects(run('delete', { action: 'confirm' }, preview, call), /does not match/);
  await assert.rejects(run('evolve', { action: 'apply' }, command('evolve-agent', 'explain how to apply 1.test'), call), /does not match/);
  await assert.rejects(run('evolve', { action: 'rollback' }, command('evolve-agent', 'rollback 2 tomorrow'), call), /does not match/);
  await assert.rejects(run('edit', { name: 'New name' }, preview, call), /does not match/);
  const confirm = command('delete-agent', 'confirm');
  const remove = () => run('delete', { action: 'confirm' }, confirm, call);
  assert.deepEqual(await remove(), { id, deleted: true });
  await remove();
  assert.deepEqual(calls.map(([op]) => op), ['agents.profile', 'agents.delete', 'agents.delete']);
  assert.deepEqual(calls[1][1], calls[2][1]);
});

test('edits send the reviewed fields, inspection reads a bounded recent history', async () => {
  const profile = { id, name: 'Keeper', instructions: 'Log calls.', model: 'pi' };
  const calls = [];
  async function call(op, params) {
    calls.push([op, params]);
    if (op === 'agents.profile') return profile;
    if (op === 'chat.read') return { messages: [{ text: 'one' }, { text: 'two' }], busy: false };
    if (op === 'evolution.get') return { revision: 1, canRollback: false };
    return { ...profile, ...params };
  }
  const edit = command('edit-agent', 'Track arrivals.');
  await assert.rejects(run('edit', { instructions: 'Track arrivals.' }, edit, call), /existing instructions/);
  await run('inspect', {}, edit, call);
  await run('edit', { instructions: 'Log calls and track arrivals.' }, edit, call);
  assert.deepEqual(calls.at(-1), ['agents.update', { id, instructions: 'Log calls and track arrivals.',
    expectedProfile: { instructions: 'Log calls.' } }]);
  const result = await run('inspect', { historyLimit: 1 }, command('inspect-agent', 'latest reply'), call);
  assert.deepEqual(result.history, { messages: [{ text: 'two' }], busy: false, truncated: true });
});

test('proposal receipts survive tool-call retries and approval binds the exact proposal and revision', async () => {
  const requests = [];
  async function call(op, params) {
    requests.push([op, params]);
    if (op === 'evolution.propose') return { revision: 3, proposal: { baseRevision: 3, requestId: params.requestId } };
    if (op === 'evolution.get') return { revision: 3, proposal: { baseRevision: 3, requestId: 'previous request/1' } };
    return { revision: 4, canRollback: true };
  }
  const propose = command('evolve-agent', 'Handle a ping.');
  const request = () => run('evolve', { action: 'propose', requirement: 'Handle a ping.' }, propose, call);
  const first = await request();
  const retry = await request();
  assert.equal(first.applyToken, retry.applyToken);
  assert.equal(requests[0][1].builderModel, 'pi');
  const status = await run('evolve', { action: 'status' }, command('evolve-agent', 'status'), call);
  assert.equal(status.applyCommand, '/skill:evolve-agent keeper apply 3.previous%20request%2F1');
  const applied = await run('evolve', { action: 'apply' }, command('evolve-agent', 'apply ' + status.applyToken), call);
  assert.deepEqual(requests.at(-1), ['evolution.apply', { id, requestId: 'previous request/1', baseRevision: 3 }]);
  assert.equal(applied.rollbackCommand, '/skill:evolve-agent keeper rollback 4');
  await run('evolve', { action: 'rollback' }, command('evolve-agent', 'rollback 4'), call);
  assert.deepEqual(requests.at(-1), ['evolution.rollback', { id, revision: 4 }]);
});

test('a retried proposal never attributes a different pending proposal to this user command', async () => {
  const alreadyReplaced = async () => ({ revision: 1, proposal: { requestId: 'from-another-user', baseRevision: 1 } });
  await assert.rejects(run('evolve', { action: 'propose', requirement: 'Answer ping.' },
    command('evolve-agent', 'Answer ping.'), alreadyReplaced), /no longer pending/);
});
