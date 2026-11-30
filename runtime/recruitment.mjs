import { runPiAuthor } from './pi-author.mjs';

const system = [
  'Design the instructions of a new Pi agent for the role described in the user message.',
  'Return only one JSON object with string fields name, id and instructions.',
  'Use the language of the request. Give the agent a short descriptive name and a unique-looking lowercase ASCII ID',
  '(1–64 characters, letters, digits and hyphens). Write concrete reusable instructions for the agent to follow.',
  'Do not perform the task yourself, run tools, or claim that an agent has already been created.',
].join(' ');

function text(value, max) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max;
}

function parseDraft(raw) {
  let draft;
  try {
    const trimmed = raw.trim();
    const fence = /^```(?:json)?\s*\n([\s\S]*)\n```$/i;
    // Some models wrap JSON in Markdown. Accept only a whole fenced object or bare JSON.
    draft = JSON.parse(trimmed.match(fence)?.[1] ?? trimmed);
  } catch { /* Validate all fields below. */ }
  if (!text(draft?.name, 96) || !text(draft.instructions, 16000) || !text(draft.id, 64) ||
      !/^[a-z0-9][a-z0-9-]{0,63}$/.test(draft.id)) {
    throw new Error('Pi returned an incomplete profile. Try a more specific description or fill in the fields yourself.');
  }
  return { name: draft.name.trim(), id: draft.id, instructions: draft.instructions.trim() };
}

const invalid = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

// Generating a preview never admits an agent. Retain each request briefly to avoid billing twice after a lost reply.
export function createRecruitment({ author = runPiAuthor } = {}) {
  const jobs = new Map();
  const closing = new AbortController();
  function checkId(requestId) {
    if (!text(requestId, 160)) throw invalid('The draft needs a request ID.');
  }
  return {
    isRunning: () => [...jobs.values()].some(job => job.result.status === 'running'),
    start({ requestId, description }) {
      checkId(requestId);
      if (!text(description, 4000)) throw invalid('Describe the agent in up to 4,000 characters.');
      description = description.trim();
      const now = Date.now();
      for (const [key, job] of jobs) {
        if (job.expiresAt <= now) jobs.delete(key);
      }
      const existing = jobs.get(requestId);
      if (existing) {
        if (existing.description !== description) throw invalid('This draft ID belongs to another description.', 409);
        return existing.result;
      }
      if (jobs.size >= 32 || [...jobs.values()].filter(job => job.result.status === 'running').length >= 4) {
        throw invalid('The recruiter is busy. Try again later.', 409);
      }
      const job = { description, expiresAt: Infinity, result: { status: 'running' } };
      jobs.set(requestId, job);
      job.task = Promise.resolve().then(() => author({ system, prompt: JSON.stringify({ description }), signal: closing.signal }))
        .then(parseDraft)
        .then(profile => { job.result = { status: 'ready', profile }; })
        .catch(error => { job.result = { status: 'failed', error: error.message }; })
        .finally(() => { job.expiresAt = Date.now() + 10 * 60 * 1000; });
      return job.result;
    },
    status({ requestId }) {
      checkId(requestId);
      const job = jobs.get(requestId);
      if (!job || job.expiresAt <= Date.now()) throw invalid('The draft expired. Generate a new draft.', 404);
      return job.result;
    },
    async close() {
      closing.abort();
      await Promise.allSettled([...jobs.values()].map(job => job.task));
      jobs.clear();
    },
  };
}
