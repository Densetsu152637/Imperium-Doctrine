#!/usr/bin/env node
// The push watch: a Git hook that logs what strict push rules would have decided and refuses nothing. This command shows,
// installs, checks and removes it, and reports its log. Nothing else installs it. See scripts/push-watch/README.md.
import { dataDir } from './hooks/lib/data-dir.mjs';
import { isMain } from './hooks/lib/hook-io.mjs';
import { NEEDED_GIT, SetupError } from './push-watch/git-config.mjs';
import { readRecords } from './push-watch/hook/log.mjs';
import { renderReport } from './push-watch/report.mjs';
import { install, places, survey, undo } from './push-watch/setup.mjs';

const USAGE = `usage: node scripts/push-watch.mjs <command>
  show     what install would change; changes nothing
  install  add the hook to your global Git configuration
  status   whether it is installed and working
  report   the logged pushes and which of them strict rules would have refused (--all: every one)
  undo     take the hook out again`;

const indent = (text) => text.trimEnd().split('\n').map((line) => `    ${line}`).join('\n');
const undoCommand = () => `node "${process.argv[1]}" undo`;

function show(folder) {
  const found = survey(folder);
  return [
    found.installed ? `Installed: ${found.configFile} already holds the entry.` : `install adds these lines to the end of ${found.configFile}:`,
    indent(found.entry),
    `The entry names this file, ${found.at.hookConfig}, which install writes:`,
    indent(found.hookConfig),
    'and it writes these files:',
    ...found.fileNames.map((name) => `    ${name}`),
    `The log goes to ${found.at.log}. No push is refused, and nothing happens for programs that Claude did not start.`,
    found.versionFits ? `This Git, ${found.version}, can run it.` : `This Git, ${found.version}, cannot run it: ${NEEDED_GIT} or newer is needed.`,
    `Undo: ${undoCommand()}`,
  ];
}

function status(folder) {
  const found = survey(folder);
  const { records } = readRecords(found.at.log);
  const elsewhere = !found.installed && found.record && found.record.configFile !== found.configFile;
  return [
    `installed: ${found.installed ? 'yes' : 'no'} (${found.configFile})`,
    ...(elsewhere ? [`note: it was installed in ${found.record.configFile}, which Git does not use now`] : []),
    ...(found.installed ? [
      `active: ${found.active && found.versionFits ? 'yes' : 'no'}`,
      `hook files: ${found.filesCurrent ? 'those of this version' : 'missing or of another version; run install again'}`,
    ] : []),
    `Git: ${found.version}${found.versionFits ? '' : ` (too old: ${NEEDED_GIT} or newer is needed)`}`,
    'mode: watch only, no push is refused',
    `log: ${records.length} pushes${records.length ? `, last ${records.at(-1).time}` : ''} (${found.at.log})`,
  ];
}

function runInstall(folder) {
  const planned = show(folder);
  const { configFile, changedConfig } = install(folder);
  return changedConfig ? [...planned, '', `Done: the entry is in ${configFile}.`] : ['The hook files are up to date; the Git configuration was not changed.'];
}

function runUndo(folder) {
  const { configFile, changedConfig, log } = undo(folder);
  return [changedConfig ? `Done: the entry is out of ${configFile}.` : `${configFile} holds no entry of the push watch.`, `The log stays in ${log}.`];
}

const COMMANDS = Object.freeze({
  show,
  install: runInstall,
  status,
  report: (folder, options) => [renderReport(readRecords(places(folder).log), options.includes('--all'))],
  undo: runUndo,
});

function main([name = 'show', ...options]) {
  const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : null;
  const known = name === 'report' ? ['--all'] : [];
  if (!command || options.some((option) => !known.includes(option))) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    process.stdout.write(`${command(dataDir(), options).join('\n')}\n`);
    return 0;
  } catch (error) {
    if (!(error instanceof SetupError)) throw error;
    process.stderr.write(`${error.message}\nThe Git configuration was not changed.\n`);
    return 1;
  }
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
