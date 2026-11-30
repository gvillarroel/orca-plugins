import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { callLocal } from '../../plugins/pi-durable/local-client.mjs';

const slash = /^\/skill:(inspect-agent|edit-agent|evolve-agent|delete-agent) +([a-z0-9][a-z0-9-]{0,63})(?:\s+([\s\S]+))?$/;
const applyToken = /^([1-9]\d*)\.(\S+)$/;
const editable = ['name', 'model', 'instructions'];

export function parseUserCommand(text, source) {
  if (source !== 'interactive' && source !== 'rpc') return null;
  const match = slash.exec(text.trimEnd());
  if (!match) return null;
  return { skill: match[1], id: match[2], args: (match[3] ?? '').trim(), tail: text.slice(text.indexOf(' ') + 1).trim(), reviewed: null };
}

// Bind the current user input to the expanded skill on the active branch. A queued
// prompt, a tool result or a command quoted in the conversation cannot authorize a write.
export function currentCommand(command, ctx, id) {
  const entry = ctx.sessionManager.getBranch().findLast(e => e.type === 'message' && e.message.role === 'user');
  const content = entry?.message.content;
  const text = typeof content === 'string' ? content : content?.find(part => part.type === 'text')?.text;
  const expanded = text?.match(/^<skill name="([^"]+)" location="[^"]+">\n[\s\S]*?\n<\/skill>(?:\n\n([\s\S]+))?$/);
  if (!command || !entry?.id || command.id !== id || expanded?.[1] !== command.skill ||
      (expanded[2] || '').trim() !== command.tail) {
    throw new Error('Enter the lifecycle skill command with the exact agent ID in your Pi chat.');
  }
  return entry.id;
}

function proposalToken(proposal) {
  if (!proposal) return null;
  return proposal.baseRevision + '.' + encodeURIComponent(proposal.requestId);
}

function evolutionResult(id, state) {
  const token = proposalToken(state.proposal);
  return { id, ...state, applyToken: token,
    ...(token && { applyCommand: '/skill:evolve-agent ' + id + ' apply ' + token }),
    ...(state.canRollback && { rollbackCommand: '/skill:evolve-agent ' + id + ' rollback ' + state.revision }) };
}

export async function performLifecycle(tool, params, command, sessionId, entryId, signal, call = callLocal) {
  const { id } = params;
  const post = (operation, data = { id }) => call(operation, data, { signal });
  if (tool === 'inspect' && ['inspect-agent', 'edit-agent'].includes(command.skill)) {
    const profile = await post('agents.profile');
    command.reviewed = profile;
    if (command.skill === 'edit-agent') return { profile };
    const [history, evolution] = await Promise.all([post('chat.read'), post('evolution.get')]);
    const recent = params.historyLimit ?? 8;
    const messages = recent === 0 ? [] : history.messages.slice(-recent);
    return { profile, evolution: evolutionResult(id, evolution), history: { ...history, messages,
      truncated: Boolean(history.truncated || messages.length < history.messages.length) } };
  }
  if (tool === 'edit' && command.skill === 'edit-agent' && command.args) {
    const changes = Object.fromEntries(editable.filter(key => params[key] !== undefined).map(key => [key, params[key]]));
    if (!Object.keys(changes).length) throw new Error('Supply the profile fields the user asked to change.');
    if (changes.instructions !== undefined && !command.reviewed) {
      throw new Error('Read the existing instructions with inspect_durable_agent before editing them.');
    }
    const profile = command.reviewed || await post('agents.profile');
    const expectedProfile = Object.fromEntries(Object.keys(changes).map(key => [key, profile[key]]));
    return post('agents.update', { id, ...changes, expectedProfile });
  }
  if (tool === 'delete' && command.skill === 'delete-agent') {
    if (params.action === 'preview' && command.args !== 'confirm') {
      const { name, agentFile } = await post('agents.profile');
      return { id, name, agentFile, confirmCommand: '/skill:delete-agent ' + id + ' confirm' };
    }
    if (params.action === 'confirm' && command.args === 'confirm') {
      return post('agents.delete', { id, requestId: 'delete-' + id });
    }
  }
  if (tool === 'evolve' && command.skill === 'evolve-agent') {
    const { action, requirement, builderModel, acceptance } = params;
    if (action === 'status') return evolutionResult(id, await post('evolution.get'));
    const [verb, argument, ...rest] = command.args.split(/\s+/);
    if (action === 'apply' && verb === 'apply' && !rest.length) {
      const match = applyToken.exec(argument ?? '');
      if (match) return evolutionResult(id, await post('evolution.apply', { id, requestId: decodeURIComponent(match[2]), baseRevision: Number(match[1]) }));
    }
    if (action === 'rollback' && verb === 'rollback' && !rest.length && /^[1-9]\d*$/.test(argument ?? '')) {
      return evolutionResult(id, await post('evolution.rollback', { id, revision: Number(argument) }));
    }
    if (action === 'propose' && command.args && !['status', 'apply', 'rollback'].includes(verb)) {
      const receipt = 'p-' + createHash('sha256').update(JSON.stringify([sessionId, entryId, id])).digest('hex').slice(0, 24);
      let state = await post('evolution.propose', { id, requestId: receipt, requirement, builderModel: builderModel ?? 'pi', acceptance });
      const deadline = Date.now() + 15000;
      while (state.job?.status === 'running' && state.job.requestId === receipt && Date.now() < deadline) {
        await delay(500, undefined, { signal });
        state = await post('evolution.get');
      }
      if (state.proposal?.requestId !== receipt && state.job?.requestId !== receipt) {
        throw new Error('This proposal is no longer pending. Run /skill:evolve-agent ' + id + ' status to inspect the current revision.');
      }
      return evolutionResult(id, state);
    }
  }
  throw new Error('The operation does not match the user’s skill command. Ask the user to enter the exact command for this action.');
}
