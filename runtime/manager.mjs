import { createHash, randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { anthropicProvider } from '@earendil-works/pi-ai/providers/anthropic';
import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai/providers/faux';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { configure, createRegistry, defineDoc, Harness, InboxDoc, LiveDoc } from '@earendil-works/pi-durable';
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node';
import { acceptNativeResults, cancelNativeTurn, nativeContext, nativeExtension, pendingNativeRound, prepareNativeInput } from './native-tools.mjs';
import { commitScriptReply, createEvolutionManager, evaluateForChat, evolutionIsRunning, scriptDoc } from './evolution-state.mjs';
import { demoEvolutionReply } from './evolution.mjs';
import { activeNativeTurn, createNativeLedger } from './native-pi.mjs';
import { createRecruitment } from './recruitment.mjs';
import { agentFilePath, loadAgentFile, publishAgentFile, recoverAgentFiles, retireAgentFile } from './agent-files.mjs';

const rosterDoc = defineDoc({
  kind: 'orca.agent-roster', version: 1, scope: 'conversation', history: 'latest', fork: 'initial',
  initial: () => ({ agents: [] }), checkpointWhen: () => false,
});
const keys = { openai: 'OPENAI_API_KEY', anthropic: 'ANTHROPIC_API_KEY' };
const supportedModels = ['demo', 'openai/gpt-4.1-mini', 'anthropic/claude-sonnet-4-6'];
const CHAT_MESSAGE_LIMIT = 80;
const CHAT_JSON_BYTES = 160 * 1024;

function invalid(message, status = 400) {
  return Object.assign(new Error(message), { status, statusCode: status });
}

function string(value, field, limit, { empty = false } = {}) {
  if (typeof value !== 'string' || (!empty && !value.trim()) || value.length > limit) {
    throw invalid(`${field} must be ${empty ? '' : 'nonempty '}text of at most ${limit} characters.`);
  }
  return value;
}

function agentId(id) {
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) {
    throw invalid('ID must be 1–64 lowercase letters, digits or hyphens and begin with a letter or digit.');
  }
  return id;
}

function findProfile(roster, id) {
  agentId(id);
  const profile = roster.agents.find((item) => item.id === id);
  if (!profile) throw invalid('Agent not found.', 404);
  return profile;
}

function textContent(content) {
  if (typeof content === 'string') return content;
  return (content ?? []).filter((part) => part.type === 'text').map((part) => part.text).join('');
}

function userInput(text, content) {
  if (content === undefined) return string(text, 'Message', 32000);
  if (text !== undefined || !Array.isArray(content) || !content.length || content.length > 32) {
    throw invalid('Supply either a text message or up to 32 ordered text and image blocks.');
  }
  let images = 0;
  let bytes = 0;
  let characters = 0;
  const blocks = content.map((part) => {
    if (part?.type === 'text' && typeof part.text === 'string') {
      characters += part.text.length;
      return { type: 'text', text: part.text };
    }
    if (part?.type !== 'image' || !['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(part.mimeType) ||
        typeof part.data !== 'string' || !part.data.length || part.data.length % 4 !== 0 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(part.data)) {
      throw invalid('Use text or a PNG, JPEG, WebP or GIF image encoded as base64.');
    }
    images++;
    bytes += Buffer.byteLength(part.data, 'base64');
    return { type: 'image', mimeType: part.mimeType, data: part.data };
  });
  if (images > 4 || bytes > 8 * 1024 * 1024 || characters > 32000) {
    throw invalid('A message supports 32,000 characters and up to four images totaling 8 MiB.');
  }
  return images ? blocks : string(textContent(blocks), 'Message', 32000);
}

function sameInput(original, input) {
  if (typeof input === 'string') {
    return (typeof original === 'string' || original.every((part) => part.type === 'text')) &&
      textContent(original) === input;
  }
  return Array.isArray(original) && original.length === input.length && input.every((part, index) => {
    const saved = original[index];
    return saved.type === part.type && (part.type === 'text' ? saved.text === part.text :
      saved.data === part.data && saved.mimeType === part.mimeType);
  });
}

function clip(text, limit) {
  if (text.length <= limit) return text;
  // Avoid splitting a UTF-16 surrogate pair at the display boundary.
  const end = /[\uD800-\uDBFF]/.test(text[limit - 1]) ? limit - 1 : limit;
  return text.slice(0, end) + '…';
}

async function chatSnapshot(tx, conversationId) {
  const inbox = await tx.doc(InboxDoc, conversationId);
  const live = await tx.doc(LiveDoc, conversationId);
  const result = { messages: [], busy: Boolean(live.run || inbox.items.length) };
  let bytes = 0;
  function appendNewest(role, content) {
    const original = role === 'user' && Array.isArray(content) ?
      content.map((part) => part.type === 'image' ? '[Image]' : part.text || '').join('') : textContent(content);
    if (!original) return true;
    const text = clip(original, 12000);
    const size = Buffer.byteLength(JSON.stringify({ role, text })) + 1;
    if (result.messages.length >= CHAT_MESSAGE_LIMIT || bytes + size > CHAT_JSON_BYTES) {
      result.truncated = true;
      return false;
    }
    if (text !== original) result.truncated = true;
    bytes += size;
    result.messages.push({ role, text });
    return true;
  }

  let room = true;
  for (let i = inbox.items.length - 1; i >= 0 && room; i--) {
    const item = inbox.items[i];
    if (item.mode !== 'write') room = appendNewest('user', item.content);
  }
  let cursor;
  let pages = 0;
  while (room && pages < 6) {
    const page = await tx.scanEntries({ conversationId, order: 'descending' }, 32, cursor);
    pages++;
    for (const entry of page.items) {
      if (entry.kind !== 'pi.user' && entry.kind !== 'pi.assistant') continue;
      for (const { role, content } of (entry.model ?? []).toReversed()) {
        if (role === 'user' || role === 'assistant') room = appendNewest(role, content);
        if (!room) break;
      }
      if (!room) break;
    }
    cursor = page.next;
    if (cursor === undefined) break;
  }
  if (cursor !== undefined) result.truncated = true;
  result.messages.reverse();
  const partial = textContent(live.generation?.message?.content);
  if (partial) {
    result.liveText = clip(partial, 8000);
    if (partial !== result.liveText) result.truncated = true;
  }
  if (live.runFailure) result.error = clip(live.runFailure.detail || live.runFailure.reason, 2000);
  return result;
}

function demoProvider() {
  const demo = fauxProvider({ models: [{ id: 'faux-1' }, { id: 'faux-script-editor' }] });
  // Script each actual model invocation, including ones resumed after restarting the host.
  function reply(transcript, _options, _state, model) {
    const lastUser = transcript.messages.findLast((message) => message.role === 'user');
    const text = textContent(lastUser?.content);
    if (model.id === 'faux-script-editor') return fauxAssistantMessage(demoEvolutionReply(text));
    return fauxAssistantMessage('Demo echo: ' + text);
  }
  const provider = { ...demo.provider };
  for (const method of ['stream', 'streamSimple']) {
    provider[method] = (...args) => {
      demo.appendResponses([reply]);
      return demo.provider[method](...args);
    };
  }
  return provider;
}

function modelRef(model, models) {
  if (model === 'demo') return { provider: 'faux', modelId: 'faux-1' };
  string(model, 'Model', 160);
  const [provider, modelId, extra] = model.split('/');
  if (extra !== undefined || !Object.hasOwn(keys, provider) || !models.getModel(provider, modelId)) {
    throw invalid('Select demo or a supported OpenAI or Anthropic provider/model ID.');
  }
  return { provider, modelId };
}

export async function openManager({ dataDir, env = process.env, now = Date.now }) {
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  const models = createModels({ authContext: {
    env: async (name) => env[name],
    fileExists: async () => false,
  } });
  models.setProvider(openaiProvider());
  models.setProvider(anthropicProvider());
  models.setProvider(demoProvider());
  const storage = await openNodeSqliteStorage(join(dataDir, 'agents.sqlite'));
  const registry = createRegistry();
  registry.install(nativeExtension);
  const harness = await Harness.open(storage, {
    models, registry, now, settings: { afterFailedRun: 'continue', extensions: [] },
  }, context);
  let root;
  try {
    root = await harness.root(context);
    harness.resume();
  } catch (error) {
    await harness.close(context);
    throw error;
  }

  const profiles = async () => (await harness.snapshot(rosterDoc, root.id, context)) ?? { agents: [] };
  function publicProfile({ id, name, instructions, model }) {
    return { id, name, instructions, model, managed: true, agentFile: agentFilePath(dataDir, id) };
  }
  const find = async (tx, id) => findProfile(await tx.doc(rosterDoc, root.id), id);
  const publish = (profile, state, options) => publishAgentFile(dataDir, profile, state, options);
  async function publishProfile(tx, profile, options) {
    await publish(profile, await tx.doc(scriptDoc, profile.conversationId), options);
    return publicProfile(profile);
  }
  function definitionFor(id) {
    return root.commit(async tx => {
      const profile = await find(tx, id);
      return loadAgentFile(dataDir, profile, await tx.doc(scriptDoc, profile.conversationId));
    }, context);
  }
  function availableModels() {
    return supportedModels.filter((model) => model === 'demo' || env[keys[model.split('/')[0]]]?.trim());
  }
  function newModel(model) {
    // Pi chooses its physical model at dispatch time. Clear the server-side model
    // on conversion so the service cannot send this profile to a previous provider.
    if (model === 'pi') return null;
    if (!supportedModels.includes(model)) throw invalid('Select a supported model from the helper’s model list.');
    const ref = modelRef(model, models);
    if (model !== 'demo' && !env[keys[ref.provider]]?.trim()) {
      throw invalid(`Set ${keys[ref.provider]} in the helper environment and restart it to select this model.`, 422);
    }
    return ref;
  }
  const conversationFor = async (id) => {
    const { conversationId } = findProfile(await profiles(), id);
    return harness.conversation(conversationId, context);
  };
  function redactError(message) {
    for (const key of Object.values(keys)) {
      if (env[key]) message = message.replaceAll(env[key], '[redacted]');
    }
    return message;
  }

  const evolution = createEvolutionManager({
    root, harness, now, find, publish,
    list: async () => (await profiles()).agents, availableModels: () => ['pi', ...availableModels()], redact: redactError,
    modelRef: model => model === 'demo' ? { provider: 'faux', modelId: 'faux-script-editor' } : modelRef(model, models),
  });
  try {
    await root.commit(async tx => {
      const { agents } = await tx.doc(rosterDoc, root.id);
      await recoverAgentFiles(dataDir, new Set(agents.map(profile => profile.id)));
      for (const profile of agents) await publishProfile(tx, profile);
    }, context);
    await evolution.recover();
  }
  catch (error) { await evolution.close(); await harness.close(context); throw error; }

  const recruitment = createRecruitment();
  return {
    availableModels,
    native: createNativeLedger({ root, find, definitionFor, now }),
    recruitment,
    evolution,

    async canStopForUpgrade() {
      if (recruitment.isRunning()) return false;
      return root.commit(async tx => {
        const { agents } = await tx.doc(rosterDoc, root.id);
        for (const { conversationId } of agents) {
          const live = await tx.doc(LiveDoc, conversationId);
          const inbox = await tx.doc(InboxDoc, conversationId);
          if (live.run || inbox.items.length || await activeNativeTurn(tx, conversationId, now()) ||
              await evolutionIsRunning(tx, conversationId)) return false;
        }
        return true;
      }, context);
    },

    async list() {
      return (await profiles()).agents.map(publicProfile);
    },

    async profile({ id }) {
      return publicProfile(await definitionFor(id));
    },

    async create({ name, id, instructions = '', model = 'demo', requestId }) {
      const requestedId = id === undefined || id === '' ? null : agentId(id);
      name = string(name, 'Name', 96).trim();
      string(instructions, 'Instructions', 16000, { empty: true });
      string(model, 'Model', 160);
      let fingerprint;
      if (requestId !== undefined) {
        string(requestId, 'Request ID', 160);
        fingerprint = createHash('sha256').update(JSON.stringify([requestedId, name, instructions, model])).digest('hex');
      }
      // Read the receipt before generating an ID or writing anything. The same commit owns
      // the receipt, metadata and conversation, including when concurrent HTTP calls retry.
      return root.commit(async (tx) => {
        const roster = await tx.doc(rosterDoc, root.id);
        if (requestId !== undefined) {
          if (roster.retired?.some((item) => item.recruitRequestId === requestId)) {
            throw invalid('The agent created by this request has been deleted.', 409);
          }
          const existing = roster.agents.find((item) => item.recruitment?.requestId === requestId);
          if (existing) {
            if (existing.recruitment.fingerprint !== fingerprint) throw invalid('This request ID was used for a different agent.', 409);
            return publishProfile(tx, existing);
          }
        }
        const stableId = requestedId ?? randomUUID();
        if (roster.retired?.some((item) => item.id === stableId)) {
          throw invalid('This agent ID was retired. Choose a new ID.', 409);
        }
        if (roster.agents.some((p) => p.id === stableId)) throw invalid('This agent ID is already in use.', 409);
        const ref = newModel(model);
        const conversation = await tx.createConversation({ ownership: { kind: 'ownerless' } });
        await configure(tx, conversation.id, { instructions, model: ref });
        const item = { id: stableId, name, instructions, model, conversationId: conversation.id };
        if (requestId !== undefined) item.recruitment = { requestId, fingerprint };
        roster.agents.push(item);
        return publishProfile(tx, item, { creating: true });
      }, context);
    },

    async delete({ id, requestId }) {
      agentId(id);
      string(requestId, 'Request ID', 160);
      return root.commit(async (tx) => {
        const roster = await tx.doc(rosterDoc, root.id);
        const previous = roster.retired?.find((item) => item.deleteRequestId === requestId);
        if (previous && previous.id !== id) throw invalid('This request ID was used to delete a different agent.', 409);
        if (roster.retired?.some((item) => item.id === id)) return { id, deleted: true };
        const profile = findProfile(roster, id);
        const live = await tx.doc(LiveDoc, profile.conversationId);
        const inbox = await tx.doc(InboxDoc, profile.conversationId);
        if (live.run || inbox.items.length || await activeNativeTurn(tx, profile.conversationId, now())) {
          throw invalid('Wait for the current turn to finish before deleting this agent.', 409);
        }
        if (await evolutionIsRunning(tx, profile.conversationId)) {
          throw invalid('Wait for the current evolution to finish before deleting this agent.', 409);
        }

        // IDs are also model IDs in saved Orca sessions. Never give a deleted model's ID
        // to a new conversation, including when a client replays an unconfirmed recruitment.
        const retired = { id, deleteRequestId: requestId };
        if (profile.recruitment) retired.recruitRequestId = profile.recruitment.requestId;
        roster.retired ??= [];
        roster.retired.push(retired);
        roster.agents.splice(roster.agents.findIndex((item) => item.id === id), 1);
        await retireAgentFile(dataDir, id);
        return { id, deleted: true };
      }, context);
    },

    async update({ id, name, instructions, model, expectedProfile }) {
      return root.commit(async (tx) => {
        const profile = findProfile(await tx.doc(rosterDoc, root.id), id);
        if (expectedProfile !== undefined) {
          const changes = { name, instructions, model };
          for (const key of Object.keys(changes)) {
            if (changes[key] !== undefined && changes[key] !== profile[key] && profile[key] !== expectedProfile?.[key]) {
              throw invalid('The agent profile changed. Read the current profile before editing ' + key + '.', 409);
            }
          }
        }
        if (name !== undefined) profile.name = string(name, 'Name', 96).trim();
        const changeInstructions = instructions !== undefined && instructions !== profile.instructions;
        const changeModel = model !== undefined && model !== profile.model;
        if (changeInstructions || changeModel) {
          const live = await tx.doc(LiveDoc, profile.conversationId);
          const inbox = await tx.doc(InboxDoc, profile.conversationId);
          if (live.run || inbox.items.length || await activeNativeTurn(tx, profile.conversationId, now())) {
            throw invalid('Wait for the current reply before editing this agent.', 409);
          }
          const changes = {};
          if (changeInstructions) {
            profile.instructions = string(instructions, 'Instructions', 16000, { empty: true });
            changes.instructions = profile.instructions;
          }
          if (changeModel) {
            changes.model = newModel(model);
            profile.model = model;
          }
          await configure(tx, profile.conversationId, changes);
        }
        return publishProfile(tx, profile);
      }, context);
    },

    async chat({ id }) {
      const conv = await conversationFor(id);
      // Read the transcript, queued inputs and live response at one commit boundary.
      const result = await conv.commit(async tx => {
        const snapshot = await chatSnapshot(tx, conv.id);
        if (await activeNativeTurn(tx, conv.id, now())) snapshot.busy = true;
        return snapshot;
      }, context);
      if (result.error) result.error = redactError(result.error);
      return result;
    },

    async turn({ id, requestId }) {
      string(requestId, 'Request ID', 160);
      const conv = await conversationFor(id);
      return conv.commit(async (tx) => {
        const input = await tx.submissionByRequest(conv.id, requestId);
        if (input?.type !== 'input') throw invalid('Message not found.', 404);
        if (input.status === 'unanswered') {
          const detail = typeof input.detail === 'string' ? input.detail : input.reason;
          return { status: 'error', error: clip(redactError(detail), 2000) };
        }
        if (input.status === 'done') {
          const answer = await tx.entry(input.answer);
          const message = answer?.model?.find((item) => item.role === 'assistant');
          if (!message) return { status: 'error', error: 'The saved reply is unavailable.' };
          return { status: 'done', text: textContent(message.content), usage: message.usage };
        }
        if (input.status === 'placed') {
          const round = await pendingNativeRound(tx, conv.id, input, now());
          if (round) return round;
          const live = await tx.doc(LiveDoc, conv.id);
          if (live.run?.inputs.includes(input.id)) {
            const text = textContent(live.generation?.message?.content);
            if (text) return { status: 'pending', text };
          }
        }
        return { status: 'pending' };
      }, context);
    },

    async toolResults({ id, requestId, results }) {
      string(requestId, 'Request ID', 160);
      const conv = await conversationFor(id);
      return conv.commit((tx) => acceptNativeResults(tx, conv.id, requestId, results, now()), context);
    },

    async cancel({ id, requestId }) {
      string(requestId, 'Request ID', 160);
      return cancelNativeTurn(harness, await conversationFor(id), requestId, context);
    },

    async send({ id, text, content, requestId, nativeTools, nativeSystem }) {
      const input = userInput(text, content);
      const grant = nativeContext(nativeTools, nativeSystem);
      string(requestId, 'Request ID', 160);
      const conv = await conversationFor(id);
      const evaluated = await evaluateForChat(await definitionFor(id), input);
      await conv.commit(async (tx) => {
        const profile = findProfile(await tx.doc(rosterDoc, root.id), id);
        if (profile.model === 'pi') throw invalid('Open this agent in its native Pi Chat tab to send a message.', 422);
        const existing = await tx.submissionByRequest(conv.id, requestId);
        await prepareNativeInput(tx, conv.id, grant, requestId, existing);
        if (existing) {
          const original = existing.entry === undefined
            ? (await tx.doc(InboxDoc, conv.id)).items.find((item) => item.id === existing.id)?.content
            : (await tx.entry(existing.entry))?.model?.[0]?.content;
          if (original !== undefined && !sameInput(original, input)) {
            throw invalid('This request ID was already used for a different message.', 409);
          }
          return;
        }
        if (await commitScriptReply(tx, conv.id, input, requestId, evaluated, now)) return;
        const { provider, modelId } = modelRef(profile.model, models);
        if (Array.isArray(input) && (profile.model === 'demo' || !models.getModel(provider, modelId)?.input.includes('image'))) {
          throw invalid('This agent’s model accepts text only.', 422);
        }
        const key = keys[provider];
        if (key && !env[key]?.trim()) throw invalid(`Set ${key} in the helper environment and restart it before sending.`, 422);
        await conv.submit(tx, { type: 'input', content: input, requestId });
      }, context);
      return { accepted: true };
    },

    async close() { await recruitment.close(); await evolution.close(); await harness.close(context); },
  };
}
