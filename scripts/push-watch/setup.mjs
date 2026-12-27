// Installing, checking and removing the push watch. The hook files are copied out of the plugin into its data folder:
// that path stays the same when the plugin is updated, and an update never changes the hook until install is run again.
import fs from 'node:fs';
import path from 'node:path';
import { addEntry, quoteValue, removeEntry, renderEntry } from './config-entry.mjs';
import {
  NEEDED_GIT, SetupError, changeConfig, git, gitVersion, globalConfigFile, listSettings, readText, replaceFile, runsConfiguredHooks,
} from './git-config.mjs';

export const HOOK_NAME = 'doctrine-push-watch';
const SOURCE = path.join(import.meta.dirname, 'hook');
const slashes = (file) => file.replace(/\\/g, '/');
const latin1 = (text) => Buffer.from(text, 'utf8').toString('latin1');

/** Every place the push watch uses, below the plugin's data folder. */
export function places(dataFolder) {
  const root = path.join(path.resolve(dataFolder), 'push-watch');
  return {
    root,
    hook: path.join(root, 'hook'),
    hookConfig: path.join(root, 'hook.gitconfig'),
    record: path.join(root, 'install.json'),
    log: path.join(root, 'log'),
    includePath: slashes(path.join(root, 'hook.gitconfig')),
  };
}

/** The command Git runs: nothing unless Claude started the process, nothing when the launcher is gone, and never a failure. */
function hookCommand(launcher) {
  const quoted = `'${slashes(launcher).replace(/'/g, `'\\''`)}'`;
  return `f() { if [ -n "$CLAUDECODE" ] && [ -f ${quoted} ]; then sh ${quoted} "$@" >/dev/null 2>&1; fi; :; }; f`;
}

const renderHookConfig = ({ hook }) => [
  '# Written by the push watch of Imperium Doctrine. It only writes a log and never refuses a push.',
  `[hook "${HOOK_NAME}"]`,
  `\tcommand = ${quoteValue(hookCommand(path.join(hook, 'launch.sh')))}`,
  '\tevent = pre-push',
  '',
].join('\n');

/** The files install writes, as `[target, content]`. A checkout may have given them Windows line ends, which sh cannot read. */
function hookFiles(at) {
  const copies = fs.readdirSync(SOURCE).sort()
    .map((name) => [path.join(at.hook, name), fs.readFileSync(path.join(SOURCE, name), 'utf8').replace(/\r\n/g, '\n')]);
  return [...copies, [path.join(at.hook, 'node-path'), `${slashes(process.execPath)}\n`], [at.hookConfig, renderHookConfig(at)]];
}

function writeWhole(file, content) {
  const draft = `${file}.${process.pid}.new`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    fs.writeFileSync(draft, content, { flush: true });
    replaceFile(draft, file);
  } finally {
    fs.rmSync(draft, { force: true });
  }
}

function readRecord(at) {
  try {
    return JSON.parse(fs.readFileSync(at.record, 'utf8'));
  } catch {
    return null;
  }
}

const isEntry = (at) => (setting) => setting === `include.path\n${latin1(at.includePath)}`;
const hasEntry = (file, at) => listSettings(file).some(isEntry(at));

/** What install would do, or has done, without changing anything. */
export function survey(dataFolder) {
  const at = places(dataFolder);
  const record = readRecord(at);
  const configFile = globalConfigFile();
  const files = hookFiles(at);
  const isCurrent = ([file, content]) => fs.existsSync(file) && fs.readFileSync(file, 'utf8') === content;
  const version = gitVersion();
  const active = git('config', '--global', '--includes', '--get-all', `hook.${HOOK_NAME}.command`);
  const switchedOff = [HOOK_NAME, 'pre-push']
    .some((name) => git('config', '--global', '--includes', '--type=bool', '--get', `hook.${name}.enabled`).out.trim() === 'false');
  return {
    at,
    record,
    configFile,
    entry: renderEntry(at.includePath),
    hookConfig: renderHookConfig(at),
    fileNames: files.map(([file]) => file),
    installed: hasEntry(configFile, at),
    filesCurrent: files.every(isCurrent),
    active: active.ok && !switchedOff,
    version,
    versionFits: runsConfiguredHooks(version),
  };
}

export function install(dataFolder) {
  const { at, record, configFile, installed, version, versionFits } = survey(dataFolder);
  if (!versionFits) throw new SetupError(`Git ${NEEDED_GIT} or newer is needed for hooks from the configuration; this is Git ${version}.`);
  if (/[\r\n]/.test(at.root)) throw new SetupError('The data folder has a line break in its name.');
  if (record && record.configFile !== configFile && hasEntry(record.configFile, at)) {
    throw new SetupError(`The push watch is installed in ${record.configFile}, but Git now uses ${configFile}. Run undo first.`);
  }
  // The entry comes last: an interruption before it leaves files that nothing uses.
  for (const [file, content] of hookFiles(at)) writeWhole(file, content);
  if (listSettings(at.hookConfig).length !== 2) throw new SetupError(`Git does not read ${at.hookConfig} as expected.`);
  if (installed) return { configFile, changedConfig: false };
  const before = readText(configFile);
  writeWhole(at.record, `${JSON.stringify({
    configFile, created: !fs.existsSync(configFile), addedNewline: addEntry(before, at.includePath).addedNewline,
  }, null, 2)}\n`);
  changeConfig(configFile, (text) => addEntry(text, at.includePath).text, (settings) => [...settings, `include.path\n${latin1(at.includePath)}`]);
  return { configFile, changedConfig: true };
}

/** Take the entry out of the configuration first, then remove the hook files. The log stays. */
export function undo(dataFolder) {
  const at = places(dataFolder);
  const record = readRecord(at);
  const configFile = record?.configFile ?? globalConfigFile();
  const present = hasEntry(configFile, at);
  if (present) {
    changeConfig(configFile, (text) => {
      const rest = removeEntry(text, at.includePath, record?.addedNewline ?? false);
      if (rest === null) throw new SetupError(`The entry in ${configFile} was rewritten by hand; remove its line yourself: ${at.includePath}`);
      return rest === '' && record?.created ? null : rest;
    }, (settings) => settings.filter((setting) => !isEntry(at)(setting)));
  }
  fs.rmSync(at.hookConfig, { force: true });
  fs.rmSync(at.hook, { recursive: true, force: true, maxRetries: 5 });
  fs.rmSync(at.record, { force: true });
  return { configFile, changedConfig: present, log: at.log };
}
