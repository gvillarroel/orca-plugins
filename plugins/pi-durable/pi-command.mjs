import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { delimiter, isAbsolute, join, resolve } from 'node:path';

// Windows npm shims require a shell. Invoke the package's actual Node entry point instead.
export async function resolvePiCommand(env = process.env) {
  if (process.platform !== 'win32') return { command: 'pi', prefix: [] };
  for (const dir of (env.PATH || env.Path || '').split(delimiter).filter(isAbsolute)) {
    if (existsSync(join(dir, 'pi.exe'))) return { command: join(dir, 'pi.exe'), prefix: [] };
    if (!existsSync(join(dir, 'pi.cmd'))) continue;
    const root = join(dir, 'node_modules', '@earendil-works', 'pi-coding-agent');
    try {
      const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
      if (pkg.name === '@earendil-works/pi-coding-agent' && typeof pkg.bin?.pi === 'string') {
        return { command: process.execPath, prefix: [resolve(root, pkg.bin.pi)] };
      }
    } catch { /* Continue looking for Pi when this is a different shim. */ }
  }
  throw new Error('Install the Pi Coding Agent CLI and enable Pi in Orca Settings → Agents.');
}
