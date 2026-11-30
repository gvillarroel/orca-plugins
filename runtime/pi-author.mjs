import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { promisify } from 'node:util';
import { resolvePiCommand } from '../plugins/pi-durable/pi-command.mjs';

const execute = promisify(execFile);

export async function runPiAuthor({ system, prompt, signal, env = process.env, cwd = homedir() }) {
  signal?.throwIfAborted();
  const { command, prefix } = await resolvePiCommand(env);
  const timeout = AbortSignal.timeout(120000);
  const stop = signal ? AbortSignal.any([timeout, signal]) : timeout;
  const args = [...prefix, '--print', '--mode', 'text', '--no-session', '--no-tools', '--no-mcp',
    '--no-approve', '--no-context-files', '--no-skills', '--no-prompt-templates',
    '--offline', '--system-prompt', system];
  // Pi's print mode emits only the final assistant text, rejects truncation and uses its configured provider.
  // Feed the request on stdin so leading @, options, quotes and shell syntax are always plain text.
  const result = execute(command, args, { env: { ...env, ORCA_PI_DURABLE_AUTHOR: '1', NO_COLOR: '1' },
    cwd, windowsHide: true, shell: false, signal: stop, killSignal: 'SIGKILL', maxBuffer: 512 * 1024, encoding: 'utf8' });
  result.child.stdin.on('error', () => {}); // A failed or interrupted Pi can close its input early.
  result.child.stdin.end(prompt);
  let stdout;
  try { ({ stdout } = await result); }
  catch (error) {
    signal?.throwIfAborted();
    if (timeout.aborted) throw new Error('Pi took too long to draft a response. Try again.');
    if (error.code === 'ENOENT') throw new Error('Install Pi and restart the local Pi Durable service.');
    throw new Error('Pi could not finish the draft. Check that your configured Pi model can answer in a regular Pi session, then retry.');
  }
  if (!stdout.trim()) throw new Error('The configured Pi model returned an empty response.');
  return stdout.trim();
}
