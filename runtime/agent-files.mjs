import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const format = 'orca.pi-durable-agent';

// The registry also accepts Windows device names as IDs. "~" cannot occur in a valid ID.
export function agentFilePath(dataDir, id) {
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) throw new Error('Invalid agent file ID.');
  const directory = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(id) ? '~' + id : id;
  return resolve(dataDir, 'agents', directory, 'agent.json');
}

function contents({ id, name, model, instructions }, state) {
  return JSON.stringify({ format, version: 1, id, name, model, instructions, revision: state.revision,
    script: state.active.source }, null, 2) + '\n';
}

async function requireLocalPath(path, isDirectory) {
  let entry;
  try { entry = await lstat(path); }
  catch (error) { if (error.code === 'ENOENT') return; throw error; }
  if (entry.isSymbolicLink() || !(isDirectory ? entry.isDirectory() : entry.isFile())) {
    throw new Error('Expected a regular ' + (isDirectory ? 'directory' : 'file') + ' at ' + path + '.');
  }
}

async function checkedPath(dataDir, id) {
  const path = agentFilePath(dataDir, id);
  await requireLocalPath(dirname(dirname(path)), true);
  await requireLocalPath(dirname(path), true);
  await requireLocalPath(path, false);
  return path;
}

async function read(path) {
  try { return await readFile(path, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

// Write the approved definition before acknowledging its SQLite transaction. Startup replays
// the committed revision if a process exits between the atomic rename and the database commit.
export async function publishAgentFile(dataDir, profile, state, { creating = false } = {}) {
  const path = await checkedPath(dataDir, profile.id);
  const source = contents(profile, state);
  const existing = await read(path);
  if (existing === source) return;
  if (creating && existing !== null) {
    throw Object.assign(new Error('A different agent file already exists at ' + path + '. Choose another ID.'), { statusCode: 409 });
  }
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const stage = path + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(stage, source, { flag: 'wx', mode: 0o600, flush: true });
    await rename(stage, path);
  } finally { await rm(stage, { force: true }); }
}

export async function loadAgentFile(dataDir, profile, state) {
  const path = await checkedPath(dataDir, profile.id);
  const source = await read(path);
  if (source !== contents(profile, state)) {
    throw Object.assign(new Error('The managed agent file is missing or differs from its approved revision. ' +
      'Restart the Pi Durable service to restore ' + path + '.'), { statusCode: 409 });
  }
  return JSON.parse(source);
}

export async function retireAgentFile(dataDir, id) {
  const path = await checkedPath(dataDir, id);
  await rm(path, { force: true });
  try { await rmdir(dirname(path)); }
  catch (error) {
    // The file has been retired. An open or nonempty directory can stay in place.
    if (!['ENOENT', 'ENOTEMPTY', 'EEXIST', 'EBUSY', 'EPERM', 'EACCES'].includes(error.code)) throw error;
  }
}

export async function recoverAgentFiles(dataDir, active) {
  const agentsDir = resolve(dataDir, 'agents');
  await requireLocalPath(agentsDir, true);
  let directories;
  try { directories = await readdir(agentsDir, { withFileTypes: true }); }
  catch (error) { if (error.code === 'ENOENT') return; throw error; }
  for (const directory of directories) {
    const id = directory.name.replace(/^~/, '');
    if (!directory.isDirectory() || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) continue;
    const path = agentFilePath(dataDir, id);
    if (dirname(path) !== resolve(agentsDir, directory.name)) continue;
    const files = await readdir(dirname(path), { withFileTypes: true });
    for (const file of files) {
      if (file.isFile() && /^agent\.json\.[a-f0-9-]{36}\.tmp$/.test(file.name)) {
        await rm(resolve(dirname(path), file.name), { force: true });
      }
    }
    // Only our serialized definition in a service-owned ID folder can be an uncommitted create.
    if (!active.has(id) && files.some(file => file.name === 'agent.json' && file.isFile())) {
      let definition;
      try { definition = JSON.parse(await readFile(path, 'utf8')); }
      catch (error) { if (error instanceof SyntaxError) continue; throw error; }
      if (definition?.format === format && definition.id === id && definition.version === 1 && typeof definition.script === 'string') {
        await retireAgentFile(dataDir, id);
      }
    }
  }
}
