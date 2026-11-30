import { createHash } from 'node:crypto';
import { Type } from 'typebox';
import { callLocal } from '../../plugins/pi-durable/local-client.mjs';

export default function registerRoster(pi) {
  if (process.env.ORCA_PI_DURABLE_AUTHOR === '1') return;
  pi.registerTool({
    name: 'create_durable_agent',
    label: 'Create Pi Durable agent',
    description: 'Create a persistent local Orca agent when the user asks to recruit or create one. Write its reusable instructions from the requested role. The new agent uses the configured Pi model.',
    parameters: Type.Object({
      name: Type.String({ minLength: 1, maxLength: 96 }),
      id: Type.String({ pattern: '^[a-z0-9][a-z0-9-]{0,63}$', description: 'Stable lowercase ID, for example inventory-reviewer.' }),
      instructions: Type.String({ minLength: 1, maxLength: 16000, description: 'Instructions for future conversations with the new agent.' }),
    }),
    async execute(toolCallId, { name, id, instructions }, signal, _onUpdate, ctx) {
      const key = JSON.stringify([ctx.sessionManager.getSessionId(), toolCallId]);
      const requestId = 'pi-recruit-' + createHash('sha256').update(key).digest('hex');
      const profile = await callLocal('agents.create', { id, name, instructions, model: 'pi', requestId }, { signal });
      return { content: [{ type: 'text', text: 'Created ' + profile.name + ' (' + profile.id + '). Select Refresh in the Orca Pi Durable panel to open it.' }],
        details: { id: profile.id, name: profile.name, model: profile.model } };
    },
  });
}
