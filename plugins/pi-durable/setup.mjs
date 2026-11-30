import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { callLocal } from './local-client.mjs';
import { orcaCommand } from './native-chat.mjs';
import { resolvePiCommand } from './pi-command.mjs';

const execute = promisify(execFile);
const repository = 'https://github.com/gvillarroel/orca-plugins.git';
const pluginKey = 'gvillarroel.pi-durable';
const versionNumber = /^\d+\.\d+\.\d+$/;
const providerDir = join('integrations', 'pi-durable-provider');
const localRoster = () => callLocal('agents.list', { summary: true }, { signal: AbortSignal.timeout(1600) });
const stopLocal = expectedVersion => callLocal('service.stopForUpgrade', { expectedVersion });

async function catalogCommit(version) {
  const { plugins } = await orcaCommand(['plugin', 'list', '--environment', 'local']);
  const source = plugins.find(p => p.pluginKey === pluginKey && p.version === version)?.source;
  if (source?.kind !== 'marketplace' || source.url !== repository || source.path !== 'plugins/pi-durable' ||
      !/^[0-9a-f]{40}$/.test(source.resolvedCommit)) {
    throw new Error('Install and enable Pi Durable from the Orca Plugins catalog to use automatic setup.');
  }
  return source.resolvedCommit;
}

function windowsEnvironment() {
  const env = { ...process.env, NO_COLOR: '1', GIT_TERMINAL_PROMPT: '0' };
  env.APPDATA ||= join(homedir(), 'AppData', 'Roaming');
  env.LOCALAPPDATA ||= join(homedir(), 'AppData', 'Local');
  return env;
}

function commandInPath(filename, env) {
  for (const dir of (env.PATH || env.Path || '').split(delimiter).filter(isAbsolute)) {
    if (existsSync(join(dir, filename))) return join(dir, filename);
  }
  throw new Error('Install ' + filename + ' and restart Orca so it can find it on PATH.');
}

async function run(file, args, cwd, env) {
  const { stdout } = await execute(file, args, { cwd, env, shell: false, windowsHide: true,
    timeout: 180000, maxBuffer: 2 * 1024 * 1024, encoding: 'utf8' });
  return stdout.trim();
}

export async function verifiedCheckout({ base, version, commit, git, env, url = repository }) {
  if (!/^[a-f0-9]{40}$/.test(commit) || !versionNumber.test(version)) throw new Error('Invalid catalog release.');
  const dest = join(base, version);
  const check = async cwd => {
    const invoke = args => run(git, args, cwd, env);
    if (await invoke(['rev-parse', 'HEAD']) !== commit ||
        await invoke(['remote', 'get-url', 'origin']) !== url ||
        await invoke(['status', '--porcelain', '--untracked-files=no'])) {
      throw new Error('The existing checkout differs from the catalog release at ' + cwd + '. Choose the manual setup instructions.');
    }
  };
  if (existsSync(dest)) {
    await check(dest);
    return dest;
  }
  await mkdir(base, { recursive: true });
  const staging = await mkdtemp(join(base, '.install-'));
  try {
    await run(git, ['init', '--quiet'], staging, env);
    await run(git, ['remote', 'add', 'origin', url], staging, env);
    // Fetch exactly the commit approved by Orca, including when main has moved on.
    await run(git, ['fetch', '--quiet', '--depth=1', 'origin', commit], staging, env);
    await run(git, ['checkout', '--quiet', '--detach', commit], staging, env);
    await check(staging);
    await rename(staging, dest);
  } finally {
    // staging is a new directory created by mkdtemp for this attempt.
    await rm(staging, { recursive: true, force: true });
  }
  return dest;
}

function userPackagePaths(listing) {
  const user = listing.split('User packages:')[1]?.split('Project packages:')[0] || '';
  return user.split(/\r?\n/).filter(line => /^ {4}\S/.test(line)).map(line => resolve(line.trim()));
}

function laterVersion(a, b) {
  const next = b.split('.').map(Number);
  for (const [i, n] of a.split('.').map(Number).entries()) {
    if (n !== next[i]) return n > next[i];
  }
  return false;
}

async function updateRegistration(pi, dest, base, version) {
  const target = join(dest, providerDir);
  const getPaths = async () => userPackagePaths(await pi(['list']));
  const paths = await getPaths();
  const older = [];
  for (const path of paths) {
    if (relative(target, path) === '' || basename(path) !== 'pi-durable-provider') continue;
    const [releaseDir, ...suffix] = relative(base, path).split(sep);
    if (!versionNumber.test(releaseDir) || suffix.join(sep) !== providerDir || laterVersion(releaseDir, version)) {
      throw new Error('Pi already has another pi-durable-provider at ' + path +
        '. Keep your chosen provider or unregister its local path with pi remove before retrying.');
    }
    older.push(path);
  }
  if (!paths.some(p => relative(target, p) === '')) await pi(['install', target]);
  if (!(await getPaths()).some(p => relative(target, p) === '')) {
    throw new Error('Pi did not confirm registration of the local provider.');
  }
  // pi remove on an explicitly local path unregisters it and keeps its files.
  for (const path of older) await pi(['remove', path]);
  if (older.length && (await getPaths()).some(p => older.some(old => relative(old, p) === ''))) {
    throw new Error('Pi still lists a previous managed provider. Check pi list and retry setup.');
  }
}

async function claim(address, message) {
  const server = createServer(socket => socket.destroy());
  try {
    await new Promise((res, rej) => { server.once('error', rej); server.listen(address, res); });
    return () => new Promise(res => server.close(res));
  } catch (error) {
    if (error.code === 'EADDRINUSE') throw new Error(message);
    throw error;
  }
}

async function startHost(node, runtime, env, readRoster, version) {
  const child = spawn(node, ['server.mjs'], {
    cwd: runtime, env, detached: true, windowsHide: true, stdio: 'ignore', shell: false,
  });
  await new Promise((res, rej) => { child.once('spawn', res); child.once('error', rej); });
  child.unref();
  for (let i = 0; i < 40; i++) {
    if ((await readRoster().catch(() => null))?.runtimeVersion === version) return;
    if (child.exitCode !== null || child.signalCode) break;
    await delay(250);
  }
  throw new Error('The service did not confirm its version. Run npm start from ' + runtime + ' to see its startup log.');
}

export async function installLocalPi(report, {
  env = windowsEnvironment(), base = join(env.LOCALAPPDATA, 'Programs', 'Orca Pi Durable'),
  version, getCommit = catalogCommit, readRoster = localRoster, checkout = verifiedCheckout,
  prepare = prepareTools, launch = startHost, stop = stopLocal, port = 47896,
} = {}) {
  version ??= JSON.parse(await readFile(new URL('./orca-plugin.json', import.meta.url), 'utf8')).version;
  if (!versionNumber.test(version)) throw new Error('Invalid Pi Durable release version.');
  const lockName = createHash('sha256').update(resolve(base).toLowerCase()).digest('hex').slice(0, 24);
  const pipe = process.platform === 'win32' ? '\\\\.\\pipe\\orca-pi-durable-install-' + lockName :
    join(tmpdir(), 'orca-pi-durable-install-' + lockName + '.sock');
  const unlock = await claim(pipe, 'Another Orca window is already setting up Pi Durable. Retry when it finishes.');
  try {
    const current = await readRoster().catch(() => null);
    const upgrade = current && current.runtimeVersion !== version;
    if (upgrade) {
      if (current.runtimeVersion && laterVersion(current.runtimeVersion, version)) {
        throw new Error('A newer Pi Durable service is running. Update the Orca plugin before running setup.');
      }
      if (current.stopForUpgradeVersion !== 1) {
        throw new Error('Stop the previous Pi Durable service in the terminal where it was started (Ctrl+C), then select Set up local Pi again. Your saved agents are kept.');
      }
    }
    if (!current) {
      const releasePort = await claim({ host: '127.0.0.1', port }, 'The local service port is in use. Stop its current owner before retrying.');
      await releasePort();
    }
    report('Checking Git, Node.js, npm and Pi…');
    const { git, node, pi, deps } = await prepare(env);
    report('Getting the release approved by Orca…');
    const commit = await getCommit(version);
    const dest = await checkout({ base, version, commit, git, env });
    const runtime = join(dest, 'runtime');
    report('Preparing the local service dependencies…');
    await deps(runtime);
    if (upgrade) {
      report('Waiting for the previous service to close…');
      // Prepare the new release first. The old service checks active work before it stops.
      if (!(await stop(current.runtimeVersion))?.stopping) throw new Error('The previous service did not confirm shutdown.');
      let releasePort;
      for (let i = 0; i < 40 && !releasePort; i++) {
        try { releasePort = await claim({ host: '127.0.0.1', port }, 'Waiting for the previous service.'); }
        catch { await delay(250); }
      }
      if (!releasePort) throw new Error('The previous service is still closing. Retry setup in a moment.');
      await releasePort();
    }
    report('Registering the provider in your Pi profile…');
    await updateRegistration(pi, dest, base, version);
    if (!current || upgrade) {
      report('Starting the local service…');
      await launch(node, runtime, env, readRoster, version);
    }
    if ((await readRoster()).runtimeVersion !== version) throw new Error('The service version changed during setup.');
  } finally { await unlock(); }
}

export async function prepareTools(env, executeFile = run) {
  const node = commandInPath('node.exe', env);
  const git = commandInPath('git.exe', env);
  const nodeVersion = await executeFile(node, ['--version'], homedir(), env);
  if (Number(/^v(\d+)\./.exec(nodeVersion)?.[1] || 0) < 24) throw new Error('Install Node.js 24 or later, then restart Orca.');
  const npm = join(dirname(node), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  if (!existsSync(npm)) throw new Error('Install Node.js with npm and restart Orca.');
  let piCommand;
  try { piCommand = await resolvePiCommand(env); }
  catch {
    const fix = 'Install Pi with npm install -g @earendil-works/pi-coding-agent@1.4.0, then restart Orca.';
    const dirs = (env.PATH || env.Path || '').split(delimiter).filter(isAbsolute);
    const prefix = await executeFile(node, [npm, 'prefix', '--global'], homedir(), env);
    const userPrefix = relative(homedir(), prefix);
    // Respect an existing launcher, a system-wide npm and nonstandard Pi distributions.
    // Only install into an already configured user npm directory visible to this worker and Orca.
    if (!userPrefix || userPrefix === '..' || userPrefix.startsWith('..' + sep) || isAbsolute(userPrefix) ||
        existsSync(join(prefix, 'node_modules', '@earendil-works', 'pi-coding-agent')) ||
        !dirs.some(dir => relative(dir, prefix) === '') ||
        dirs.some(dir => ['pi.exe', 'pi.cmd', 'pi.ps1', 'pi.bat'].some(shim => existsSync(join(dir, shim))))) {
      throw new Error(fix);
    }
    try {
      await executeFile(node, [npm, 'install', '--global', '--no-fund', '--no-audit', '@earendil-works/pi-coding-agent@1.4.0'], homedir(), env);
      piCommand = await resolvePiCommand(env);
    } catch { throw new Error(fix); }
  }
  const pi = args => executeFile(piCommand.prefix.length ? node : piCommand.command, [...piCommand.prefix, ...args], homedir(), env);
  await pi(['--version']);
  return { git, node, pi, async deps(cwd) {
    const npmRun = args => executeFile(node, [npm, ...args], cwd, env);
    try { await npmRun(['ls', '--depth=0', '--omit=dev']); }
    catch { await npmRun(['ci', '--no-fund', '--no-audit']); }
  } };
}

export function registerSetup(orca, install = installLocalPi) {
  const supported = process.platform === 'win32';
  let state = { supported, status: 'idle', message: '' };
  orca.panels.handle('setup.status', async () => state);
  orca.panels.handle('setup.start', async () => {
    if (!supported) throw new Error('Use the manual setup instructions for this platform.');
    if (state.status !== 'running') {
      state = { supported, status: 'running', message: 'Starting setup…' };
      install(message => { state = { supported, status: 'running', message }; }).then(
        () => { state = { supported, status: 'ready', message: 'Pi is connected and the local service is ready.' }; },
        error => {
          // External tools can write credential-bearing diagnostics. Expose only our own messages.
          const message = error.cmd ? 'A setup command failed during: ' + state.message + ' Check the installation guide and retry.' : error.message;
          state = { supported, status: 'error', message };
        },
      );
    }
    return state;
  });
}
