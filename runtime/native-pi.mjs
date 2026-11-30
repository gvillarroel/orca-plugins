import { createHash } from 'node:crypto';
import { AssistantEntry, defineDoc, UserEntry } from '@earendil-works/pi-durable';
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context';
import { commitScriptReply, evaluateForChat } from './evolution-state.mjs';

// Pi owns the live generation and tools. Durable records the accepted user entry and final
// public answer. A crashed client can reconcile from its saved Pi session on reopening.
const ledger = defineDoc({
  kind: 'orca.native-pi', version: 1, scope: 'conversation', history: 'latest', fork: 'initial',
  initial: () => ({ active: null }), checkpointWhen: () => false,
});
const lease = 30 * 60 * 1000;
const bad = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

function key(sessionId, entryId) {
  for (const value of [sessionId, entryId]) {
    if (typeof value !== 'string' || !value.length || value.length > 160) throw bad('Invalid Pi session entry.');
  }
  return 'native-' + createHash('sha256').update(JSON.stringify([sessionId, entryId])).digest('hex');
}

function publicText(text, limit) {
  if (typeof text !== 'string' || text.length > limit) throw bad('Invalid Pi transcript text.');
  return text;
}

function usageSnapshot(value = {}) {
  function count(value) { return Number.isFinite(value) && value >= 0 ? value : 0; }
  const counts = {};
  const cost = {};
  for (const name of ['input', 'output', 'cacheRead', 'cacheWrite']) {
    counts[name] = count(value?.[name]);
    cost[name] = count(value?.cost?.[name]);
  }
  return { ...counts, totalTokens: count(value?.totalTokens), cost: { ...cost, total: count(value?.cost?.total) } };
}

async function expire(tx, conversationId, state, now) {
  if (!state.active || state.active.expires > now) return;
  const previous = await tx.submissionByRequest(conversationId, state.active.requestId);
  if (previous?.status === 'placed') tx.settleSubmission(previous.id, { status: 'unanswered', reason: 'interrupted' });
  state.active = null;
}

export async function activeNativeTurn(tx, conversationId, now) {
  const state = await tx.doc(ledger, conversationId);
  return Boolean(state.active && state.active.expires > now);
}

export function createNativeLedger({ harness, root, find, now }) {
  function withAgent(id, action) {
    return root.commit(async tx => {
      const profile = await find(tx, id);
      if (profile.model !== 'pi') throw bad('This profile no longer uses its native Pi model. Reopen its chat.', 409);
      return action(tx, profile.conversationId);
    }, context);
  }
  return {
    async begin({ id, sessionId, entryId, text, scriptable }) {
      const requestId = key(sessionId, entryId);
      publicText(text, 32000);
      const conversationId = await withAgent(id, (_tx, conversationId) => conversationId);
      const evaluated = await evaluateForChat(harness, conversationId, scriptable === true ? text : null);
      return withAgent(id, async (tx, conversationId) => {
        const state = await tx.doc(ledger, conversationId);
        const saved = await tx.submissionByRequest(conversationId, requestId);
        if (saved) {
          const original = await tx.entry(saved.entry);
          if (original?.model?.[0]?.content !== text) throw bad('This Pi entry has different content.', 409);
          if (saved.status === 'done') {
            const answer = (await tx.entry(saved.answer)).model[0];
            return { status: 'saved', text: answer.content.filter(p => p.type === 'text').map(p => p.text).join('') };
          }
          if (saved.status === 'unanswered' || state.active?.requestId !== requestId) {
            throw bad('This Pi turn was interrupted. Send a new message to continue.', 409);
          }
          state.active.expires = now() + lease;
          return { status: 'route' };
        }
        if (state.active && state.active.expires > now()) throw bad('Wait for the current Pi turn to finish.', 409);
        // Expiring an old lease writes its submission. Finish that transaction before the
        // next admission, which reads the active script and the new submission.
        if (state.active) {
          await expire(tx, conversationId, state, now());
          return { status: 'retry' };
        }
        if (await commitScriptReply(tx, conversationId, text, requestId, evaluated, now)) {
          return { status: 'saved', text: evaluated.answer };
        }
        const user = await tx.appendEntry(UserEntry, conversationId, { model: [{ role: 'user', content: text, timestamp: now() }] });
        await tx.createSubmission({ type: 'input', conversationId, requestId, status: 'placed', entry: user.id });
        state.active = { requestId, sessionId, entryId, expires: now() + lease };
        return { status: 'route' };
      });
    },
    pending({ id, sessionId }) {
      return withAgent(id, async (tx, conversationId) => {
        const state = await tx.doc(ledger, conversationId);
        return { entryId: state.active?.sessionId === sessionId ? state.active.entryId : null };
      });
    },
    finish({ id, sessionId, entryId, text, model, provider, usage, failed }) {
      const requestId = key(sessionId, entryId);
      publicText(text, 32000);
      return withAgent(id, async (tx, conversationId) => {
        const state = await tx.doc(ledger, conversationId);
        const saved = await tx.submissionByRequest(conversationId, requestId);
        if (saved?.status === 'done' || saved?.status === 'unanswered') return { saved: true };
        if (!saved || state.active?.requestId !== requestId) throw bad('This Pi turn is not current.', 409);
        if (failed) tx.settleSubmission(saved.id, { status: 'unanswered', reason: 'interrupted' });
        else {
          publicText(model, 256);
          publicText(provider, 256);
          const answer = await tx.appendEntry(AssistantEntry, conversationId, { model: [{
            role: 'assistant', content: [{ type: 'text', text }], timestamp: now(), api: 'native-pi',
            model, provider, stopReason: 'stop', usage: usageSnapshot(usage),
          }] });
          tx.settleSubmission(saved.id, { status: 'done', answer: answer.id });
        }
        state.active = null;
        return { saved: true };
      });
    },
  };
}
