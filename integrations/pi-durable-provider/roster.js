import { Type } from 'typebox';
import { recruitAgent } from './recruit.mjs';
import { registerLifecycle } from './lifecycle-tools.js';

export default function registerRoster(pi) {
  if (process.env.ORCA_PI_DURABLE_AUTHOR === '1') return;
  registerLifecycle(pi);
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
      const profile = await recruitAgent({ id, name, instructions }, ctx.sessionManager.getSessionId(), toolCallId, signal);
      return { content: [{ type: 'text', text: 'Registered ' + profile.name + ' (' + profile.id + ').\nAgent file: ' + profile.agentFile }],
        details: { id: profile.id, name: profile.name, model: profile.model, agentFile: profile.agentFile } };
    },
  });
}
