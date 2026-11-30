import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { installLocalPi, prepareTools, registerSetup, verifiedCheckout } from '../plugins/pi-durable/setup.mjs';

const exec = promisify(execFile);
const version = '0.4.0';
const ready = { runtimeVersion: version };
const provider = join('integrations', 'pi-durable-provider');
const quiet = () => {};

test('the palette starts setup once, reports progress and permits a retry after a failed command', { skip: process.platform !== 'win32' }, async () => {
  const commands = new Map(), log = [];
  const orca = { commands: { register: (name, fn) => commands.set(name, fn) }, log: line => log.push(line) };
  const attempts = [];
  const status = registerSetup(orca, async report => {
    const attempt = Promise.withResolvers();
    attempts.push(attempt);
    report('Registering Pi…');
    await attempt.promise;
  });
  const start = commands.get('setup-local-pi');
  assert.equal(status(), '');
  start();
  start();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(attempts.length, 1);
  assert.equal(status(), 'Registering Pi…');
  attempts[0].reject(Object.assign(new Error('private tool diagnostics'), { cmd: 'npm' }));
  await new Promise(resolve => setImmediate(resolve));
  assert.match(status(), /Setup failed during: Registering/);
  assert.ok(!log.join(' ').includes('private tool diagnostics'));
  start();
  await new Promise(resolve => setImmediate(resolve));
  attempts[1].resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.match(status(), /service is ready/);
});

async function directory(t) {
  const dir = await mkdtemp(join(tmpdir(), 'orca setup '));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('downloads the exact approved Git commit, reuses a clean installation and preserves edited files', async t => {
  const base = await directory(t);
  const origin = await directory(t);
  const git = async args => (await exec('git', args, { cwd: origin, windowsHide: true })).stdout.trim();
  await git(['init', '--quiet']);
  const commit = async message => {
    await git(['add', 'version.txt']);
    await git(['-c', 'user.name=Orca fixture', '-c', 'user.email=fixture@example.test',
      '-c', 'commit.gpgsign=false', 'commit', '-m', message]);
    return git(['rev-parse', 'HEAD']);
  };
  await writeFile(join(origin, 'version.txt'), 'approved');
  const approved = await commit('approved release');
  await writeFile(join(origin, 'version.txt'), 'later');
  await commit('moved main');
  const options = { base, version, commit: approved, git: 'git', env: process.env, url: origin };
  const checkout = await verifiedCheckout(options);
  assert.equal(await readFile(join(checkout, 'version.txt'), 'utf8'), 'approved');
  assert.equal(await verifiedCheckout(options), checkout);
  await writeFile(join(checkout, 'version.txt'), 'my edits');
  await assert.rejects(verifiedCheckout(options), /differs from the catalog release/);
  assert.equal(await readFile(join(checkout, 'version.txt'), 'utf8'), 'my edits');
});

function scenario(base) {
  const registrations = new Set();
  const calls = [];
  let roster;
  const options = {
    base, version, port: 0, env: process.env,
    readRoster: async () => { if (!roster) throw new Error('offline'); return roster; },
    getCommit: async () => '0'.repeat(40),
    checkout: async () => join(base, version),
    prepare: async () => ({
      async pi([command, path]) {
        if (command === 'list') return 'User packages:\n' + [...registrations].map(p => '  local\n    ' + p).join('\n');
        calls.push([command, path]);
        if (command === 'install') registrations.add(path);
        else if (command === 'remove') registrations.delete(path);
      },
      deps: async () => {},
    }),
    launch: async () => { calls.push(['start']); roster = ready; },
  };
  return { options, calls, registrations, service: next => { roster = next; } };
}

test('upgrades a managed Pi registration without touching other packages or starting a second service', async t => {
  const base = await directory(t);
  const s = scenario(base);
  const original = join(base, '0.3.0', provider);
  const target = join(base, version, provider);
  const unrelated = join(base, 'my tools');
  s.registrations.add(original).add(unrelated);
  await installLocalPi(quiet, s.options);
  await installLocalPi(quiet, s.options);
  assert.deepEqual(s.calls, [['install', target], ['remove', original], ['start']]);
  assert.deepEqual(s.registrations, new Set([target, unrelated]));
  s.service(undefined); // A new Windows session with the same release and Pi settings.
  await installLocalPi(quiet, s.options);
  assert.deepEqual(s.calls.at(-1), ['start']);
  assert.equal(s.calls.length, 4);
});

test('keeps running earlier or newer services, custom providers and newer Pi registrations intact', async t => {
  const base = await directory(t);
  const s = scenario(base);
  for (const [service, error] of [[{}, /Stop the previous/], [{ runtimeVersion: '0.5.0' }, /newer/]]) {
    s.service(service);
    await assert.rejects(installLocalPi(quiet, s.options), error);
  }
  s.service(undefined);
  for (const registered of [join(base, 'my source', provider), join(base, '1.1.0', provider)]) {
    s.registrations.add(registered);
    await assert.rejects(installLocalPi(quiet, s.options), /another pi-durable-provider/);
    s.registrations.delete(registered);
  }
  assert.deepEqual(s.calls, []);
});

test('another Orca worker cannot change the Pi registration while setup is running', async t => {
  const s = scenario(await directory(t));
  const started = Promise.withResolvers(), finish = Promise.withResolvers();
  s.options.getCommit = async () => { started.resolve(); return finish.promise; };
  const first = installLocalPi(quiet, s.options);
  await started.promise;
  try { await assert.rejects(installLocalPi(quiet, s.options), /already setting up/); }
  finally { finish.resolve('0'.repeat(40)); await first; }
  assert.equal(s.calls.length, 2);
});

test('prepares a compatible upgrade before its authenticated shutdown and respects busy agents', async t => {
  const s = scenario(await directory(t));
  s.service({ runtimeVersion: '0.3.9', stopForUpgradeVersion: 1 });
  s.options.stop = async version => {
    assert.equal(version, '0.3.9');
    throw new Error('Finish the active conversation before upgrading.');
  };
  await assert.rejects(installLocalPi(quiet, s.options), /active conversation/);
  assert.deepEqual(s.calls, []);
  s.options.stop = async () => { s.service(undefined); return { stopping: true }; };
  await installLocalPi(quiet, s.options);
  assert.deepEqual(s.calls.map(call => call[0]), ['install', 'start']);
});

test('missing Pi is installed only into an existing user npm PATH, keeping unusual launchers', { skip: process.platform !== 'win32' }, async t => {
  const base = await directory(t);
  const bin = join(base, 'node');
  const npmBin = join(bin, 'node_modules', 'npm', 'bin');
  const prefix = join(base, 'my npm');
  await mkdir(npmBin, { recursive: true });
  await mkdir(prefix);
  await writeFile(join(bin, 'node.exe'), '');
  await writeFile(join(bin, 'git.exe'), '');
  // A controlled npm CLI records the installation location and creates the regular Windows npm shim.
  await writeFile(join(npmBin, 'npm-cli.js'), [
    "const fs = require('node:fs'), path = require('node:path');",
    "const prefix = process.env.FIXTURE_NPM;",
    "if (process.argv[2] === 'prefix') console.log(prefix);",
    "else {",
    "  if (!process.argv.includes('@earendil-works/pi-coding-agent@1.4.0') || !process.argv.includes('--global')) process.exit(9);",
    "  const dir = path.join(prefix, 'node_modules', '@earendil-works', 'pi-coding-agent');",
    "  fs.mkdirSync(dir, {recursive:true});",
    "  fs.writeFileSync(path.join(dir,'package.json'), JSON.stringify({name:'@earendil-works/pi-coding-agent',bin:{pi:'index.js'}}));",
    "  fs.writeFileSync(path.join(dir,'index.js'), 'console.log(\"1.4.0\")');",
    "  fs.writeFileSync(path.join(prefix,'pi.cmd'), '');",
    "}",
  ].join('\n'));
  const env = { ...process.env, FIXTURE_NPM: prefix };
  const runNode = async (file, args, cwd, env) => {
    assert.equal(file, join(bin, 'node.exe'));
    return (await exec(process.execPath, args, { cwd, env, windowsHide: true })).stdout.trim();
  };
  delete env.Path;
  env.PATH = bin;
  await assert.rejects(prepareTools(env, runNode), /npm install -g/);
  env.PATH += delimiter + prefix;
  await writeFile(join(prefix, 'pi.cmd'), 'previous launcher');
  await assert.rejects(prepareTools(env, runNode), /npm install -g/);
  assert.equal(await readFile(join(prefix, 'pi.cmd'), 'utf8'), 'previous launcher');
  await rm(join(prefix, 'pi.cmd'));
  const { pi } = await prepareTools(env, runNode);
  assert.equal(await pi(['--version']), '1.4.0');
});
