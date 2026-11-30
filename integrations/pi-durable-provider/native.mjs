import { createAssistantMessageEventStream } from '@earendil-works/pi-ai';

const owner = 'pi-durable';
const savedId = '__saved';
const unavailable = 'This Pi Durable agent is unavailable. Check its roster and local service.';
const limit = 32000;
const levels = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

function clipped(value) {
  return value.length <= limit ? value : value.slice(0, limit - 1) + '…';
}

function transcriptText(content) {
  if (typeof content === 'string') return content;
  return (content ?? []).map(p => p.type === 'image' ? '[Image]' : p.type === 'text' ? p.text : '').join('');
}

function currentInput(branch) {
  return branch.findLast(item => item.type === 'message' && item.message.role === 'user');
}

function recentHistory(messages) {
  const recent = [];
  let chars = 0;
  for (const { role, text } of messages.slice(-16).reverse()) {
    const entry = { role, text: text.slice(0, 6000) };
    chars += JSON.stringify(entry).length;
    if (chars > 20000) break;
    recent.unshift(entry);
  }
  return recent;
}

export function backingModel(settings, registry) {
  const physical = model => model && model.provider !== owner && model.api !== 'pi-virtual';
  if (settings.defaultProvider && settings.defaultModel && settings.defaultProvider !== owner) {
    const model = registry.find(settings.defaultProvider, settings.defaultModel);
    if (!physical(model) || !registry.hasConfiguredAuth(model)) {
      throw new Error('Choose an authenticated physical default model in Pi for this workspace.');
    }
    return model;
  }
  const available = registry.getAvailable().filter(physical);
  if (!available.length) throw new Error('Configure a model in Pi with /login or a custom provider, then reopen the agent.');
  // Several credentials may be present. Do not send a workspace to an arbitrary provider.
  const vendors = new Set(available.map(model => model.provider));
  if (vendors.size > 1) throw new Error('Select a default model in Pi for this workspace before opening a durable agent.');
  return available[0];
}

export function registerNative(pi, agents, call) {
  const ids = new Set(agents.filter(a => a.model === 'pi').map(a => a.id));
  const pending = new Map();
  const answers = new Map();
  const selected = (ctx) => ctx.model?.provider === owner && ids.has(ctx.model.id) ? ctx.model.id : null;

  async function finish(id, ctx, entryId, settled) {
    const sessionId = ctx.sessionManager.getSessionId();
    const branch = ctx.sessionManager.getBranch();
    const index = branch.findIndex(entry => entry.id === entryId);
    if (index < 0) return false;
    const following = [];
    for (const item of branch.slice(index + 1)) {
      if (item.type !== 'message') continue;
      if (item.message.role === 'user') break;
      if (item.message.role === 'assistant') following.push(item.message);
    }
    const reply = following.at(-1);
    const done = ['stop', 'length'].includes(reply?.stopReason);
    if (!done && !settled) return false;
    await call('chat.nativeFinish', { id, sessionId, entryId, failed: !done,
      text: done ? clipped(transcriptText(reply.content)) : '', provider: reply?.provider, model: reply?.model, usage: reply?.usage });
    pending.delete(sessionId);
    return true;
  }

  async function reconcile(id, ctx, settled = false) {
    const sessionId = ctx.sessionManager.getSessionId();
    const entryId = pending.get(sessionId)?.entryId ??
      (await call('chat.nativePending', { id, sessionId })).entryId;
    if (entryId) await finish(id, ctx, entryId, settled);
  }

  function register(id, name) {
    pi.registerVirtualModel({ provider: owner, id, name, thinkingLevels: levels, input: ['text', 'image'],
      async route(request, ctx) {
        const live = await call('agents.profile', { id }, { signal: request.signal });
        if (live.model !== 'pi') throw new Error('The agent model changed. Reopen its Pi Chat tab.');
        // Direct calls (compaction, title generation) are ordinary physical-model calls.
        // They must never be mistaken for a new user submission.
        if (request.reason !== 'direct') {
          const sessionId = ctx.sessionManager.getSessionId();
          const entry = currentInput(ctx.sessionManager.getBranch());
          if (entry) {
            const current = pending.get(sessionId);
            if (current && current.entryId !== entry.id) await finish(id, ctx, current.entryId, true);
            const content = entry.message.content;
            const text = transcriptText(content);
            const details = { id, sessionId, entryId: entry.id, text: clipped(text),
              scriptable: text.length <= limit && (typeof content === 'string' || content.every(p => p.type === 'text')) };
            let begun = await call('chat.nativeBegin', details, { signal: request.signal });
            if (begun.status === 'retry') begun = await call('chat.nativeBegin', details, { signal: request.signal });
            if (begun.status === 'saved') {
              answers.set(sessionId, begun.text);
              return { model: ctx.modelRegistry.find(owner, savedId), thinkingLevel: 'off' };
            }
            if (begun.status !== 'route') throw new Error('The Pi Durable service could not admit this turn.');
            pending.set(sessionId, { id, entryId: entry.id });
          }
        }
        return { model: backingModel(pi.getSettings(), ctx.modelRegistry), thinkingLevel: request.thinkingLevel };
      },
    });
  }
  for (const agent of agents) if (agent.model === 'pi') register(agent.id, agent.name);

  pi.on('session_start', async (_event, ctx) => {
    // Pi normally falls back to the last physical model if a virtual profile disappears.
    // Keep a resumed retired/offline chat bound to its original identity instead.
    const last = ctx.sessionManager.getBranch().findLast(entry => entry.type === 'model_change');
    if (last?.provider === owner && !agents.some(a => a.id === last.modelId) && /^[a-z0-9][a-z0-9-]{0,63}$/.test(last.modelId)) {
      ids.add(last.modelId);
      pi.registerVirtualModel({ provider: owner, id: last.modelId, name: last.modelId,
        route: () => { throw new Error(unavailable); } });
      const placeholder = ctx.modelRegistry.find(owner, last.modelId);
      if (placeholder) await pi.setModel(placeholder);
      return;
    }
    const id = selected(ctx);
    if (id) await reconcile(id, ctx);
  });
  pi.on('before_agent_start', async (event, ctx) => {
    const id = selected(ctx);
    if (!id) return;
    const profile = await call('agents.profile', { id });
    if (profile.model !== 'pi') return;
    const result = {};
    if (profile.instructions) result.systemPrompt = event.systemPrompt + '\n\nAgent instructions:\n' + profile.instructions;
    // In a fresh workspace tab, carry over recent durable exchanges as conversation data.
    // A resumed or forked Pi session already owns its rich history, tool calls and results.
    if (!currentInput(ctx.sessionManager.getBranch())) {
      const history = await call('chat.read', { id });
      if (history.messages.length) result.message = { customType: 'pi-durable-history', display: false,
        content: 'Recent conversation with this agent:\n' + JSON.stringify(recentHistory(history.messages)) };
    }
    return result;
  });
  pi.on('agent_settled', async (_event, ctx) => {
    const item = pending.get(ctx.sessionManager.getSessionId());
    if (item) await reconcile(item.id, ctx, true);
    answers.delete(ctx.sessionManager.getSessionId());
  });
  return {
    descriptor: { id: savedId, name: 'Pi Durable saved reply', reasoning: false, input: ['text', 'image'],
      contextWindow: 128000, maxTokens: 32000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } },
    isSaved: model => model.id === savedId,
    savedStream(model, options = {}) {
      const stream = createAssistantMessageEventStream();
      const text = answers.get(options.sessionId);
      const part = { type: 'text', text: text ?? '' };
      const output = { role: 'assistant', model: model.id, provider: owner, api: model.api, timestamp: Date.now(),
        content: [part], stopReason: 'stop', usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
      if (typeof text !== 'string') {
        output.stopReason = 'error';
        output.errorMessage = 'Select a named Pi Durable agent.';
        stream.push({ type: 'error', reason: 'error', error: output });
      } else {
        stream.push({ type: 'start', partial: output });
        stream.push({ type: 'text_start', contentIndex: 0, partial: output });
        stream.push({ type: 'text_delta', contentIndex: 0, delta: text, partial: output });
        stream.push({ type: 'text_end', contentIndex: 0, content: text, partial: output });
        stream.push({ type: 'done', reason: 'stop', message: output });
      }
      stream.end();
      return stream;
    },
  };
}
