import { createHash } from 'node:crypto';
import { callLocal } from '../../plugins/pi-durable/local-client.mjs';

export async function recruitAgent({ id, name, instructions }, sessionId, toolCallId, signal, call = callLocal) {
  // A running 0.4 service would accept creation but only store the profile in SQLite.
  const service = await call('agents.list', { summary: true }, { signal });
  if (service.agentFileVersion !== 1) {
    throw new Error('Update Pi Durable in Orca and select Set up local Pi before recruiting an agent with a managed file.');
  }
  const key = JSON.stringify([sessionId, toolCallId]);
  const requestId = 'pi-recruit-' + createHash('sha256').update(key).digest('hex');
  const profile = await call('agents.create', { id, name, instructions, model: 'pi', requestId }, { signal });
  if (!profile.agentFile) {
    throw new Error('The service registered ' + profile.id + ' without confirming its agent file. Check this agent in Orca.');
  }
  return profile;
}
