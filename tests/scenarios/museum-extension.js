import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Type } from 'typebox';

export default function museum(pi) {
  pi.registerTool({
    name: 'museum_lookup', label: 'Look up exhibit',
    description: 'Look up an exhibit in the fictional Aurora museum inventory.',
    parameters: Type.Object({ exhibit: Type.String() }),
    async execute(_id, { exhibit }, _signal, _update, ctx) {
      const inventory = JSON.parse(await readFile(join(ctx.cwd, 'inventory.json'), 'utf8'));
      const room = inventory[exhibit];
      if (!room) throw new Error('Exhibit not found');
      return { content: [{ type: 'text', text: room }], details: { exhibit } };
    },
  });
}
