import { Type } from 'typebox';
import { currentCommand, parseUserCommand, performLifecycle } from './lifecycle.mjs';

const id = Type.String({ pattern: '^[a-z0-9][a-z0-9-]{0,63}$', description: 'Exact local agent ID in the user’s skill command.' });
const text = (limit, minLength = 1) => Type.String({ minLength, maxLength: limit });
const choice = (...values) => Type.Union(values.map(value => Type.Literal(value)));
const tools = [
  {
    kind: 'inspect', name: 'inspect_durable_agent', label: 'Inspect Pi Durable agent',
    description: 'Read a local profile for /skill:inspect-agent or /skill:edit-agent. Inspection includes the active script, proposal and recent history.',
    parameters: Type.Object({ id, historyLimit: Type.Optional(Type.Integer({ minimum: 0, maximum: 80 })) }),
  },
  {
    kind: 'edit', name: 'edit_durable_agent', label: 'Edit Pi Durable profile',
    description: 'Set only fields requested through /skill:edit-agent. Read the current profile with inspect_durable_agent before changing its instructions.',
    parameters: Type.Object({ id, name: Type.Optional(text(96)), instructions: Type.Optional(text(16000, 0)), model: Type.Optional(text(160)) }),
  },
  {
    kind: 'evolve', name: 'evolve_durable_agent', label: 'Evolve Pi Durable script',
    description: 'Propose, inspect, apply or roll back the active agent script from /skill:evolve-agent. Use action status to check a running proposal. For apply and rollback the tool reads the token or revision directly from the user’s command.',
    parameters: Type.Object({ id, action: choice('propose', 'status', 'apply', 'rollback'), requirement: Type.Optional(text(3000)),
      builderModel: Type.Optional(text(160)), acceptance: Type.Optional(Type.Array(Type.Object({ input: text(1000), expected: text(1000) }), { maxItems: 1 })) }),
  },
  {
    kind: 'delete', name: 'delete_durable_agent', label: 'Retire Pi Durable agent',
    description: 'Preview an agent for /skill:delete-agent. Use confirm only when the user has entered the matching confirmation command.',
    parameters: Type.Object({ id, action: choice('preview', 'confirm') }),
  },
];

export function registerLifecycle(pi) {
  let current = null;
  pi.on('input', (event, ctx) => {
    current = { sessionId: ctx.sessionManager.getSessionId(), command: parseUserCommand(event.text, event.source) };
    return { action: 'continue' };
  });
  pi.on('session_shutdown', () => { current = null; });
  for (const { kind, ...tool } of tools) {
    pi.registerTool({ ...tool,
      async execute(_toolCallId, params, signal, _onUpdate, ctx) {
        const sessionId = ctx.sessionManager.getSessionId();
        const command = sessionId === current?.sessionId ? current.command : null;
        const entryId = currentCommand(command, ctx, params.id);
        const result = await performLifecycle(kind, params, command, sessionId, entryId, signal);
        return { content: [{ type: 'text', text: JSON.stringify(result) }], details: result };
      },
    });
  }
}
