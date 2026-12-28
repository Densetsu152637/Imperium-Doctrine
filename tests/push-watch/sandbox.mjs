// A throwaway computer for the push watch: its own home, global Git configuration, plugin data folder and remotes. No
// test reads or writes the real configuration, and Git may only use local folders as remotes.
import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gitVersion, runsConfiguredHooks } from '../../scripts/push-watch/git-config.mjs';

const CLI = path.join(import.meta.dirname, '..', '..', 'scripts', 'push-watch.mjs');
const slashes = (file) => file.replace(/\\/g, '/');

/** A reason to skip, or false: only Git 2.54 and newer run hooks from the configuration. */
export const tooOld = runsConfiguredHooks(gitVersion()) ? false : `Git ${gitVersion()} runs no hooks from the configuration`;

export const USER_CONFIG = '[user]\n\tname = Tester\n\temail = tester@example.invalid\n[gc]\n\tauto = 0\n[maintenance]\n\tauto = false\n';

export function makeSandbox(t, { config = USER_CONFIG } = {}) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'push-watch-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const at = (...parts) => slashes(path.join(root, ...parts));
  // The name holds what is hard to quote: a space, an apostrophe, a dollar sign and a letter outside ASCII.
  const data = at("pl ug'in $data é");
  const configFile = at('home', '.gitconfig');
  fs.mkdirSync(at('home'));
  if (config !== null) fs.writeFileSync(configFile, config, 'latin1');
  const inherited = Object.entries(process.env).filter(([name]) => !/^(GIT_|CLAUDE|DOCTRINE_)/i.test(name));
  const env = {
    ...Object.fromEntries(inherited),
    HOME: at('home'), USERPROFILE: at('home'), GIT_CONFIG_GLOBAL: configFile, GIT_CONFIG_NOSYSTEM: '1',
    GIT_ALLOW_PROTOCOL: 'file', GIT_TERMINAL_PROMPT: '0', DOCTRINE_DATA_DIR: data,
  };
  const claude = { CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'test-session' };
  const run = (program, args, { cwd = root, extra = {}, input } = {}) =>
    spawnSync(program, args, { cwd, env: { ...env, ...extra }, encoding: 'utf8', input, timeout: 60_000 });
  const git = (cwd, ...args) => {
    const done = run('git', args, { cwd });
    assert.equal(done.status, 0, `git ${args.join(' ')}: ${done.stderr}`);
    return done.stdout.trim();
  };
  const logFolder = path.join(data, 'push-watch', 'log');
  return {
    root, at, data, configFile, env, claude, run, git, logFolder,
    cli: (...args) => run(process.execPath, [CLI, ...args]),
    cliWith: (extra, ...args) => run(process.execPath, [CLI, ...args], { extra }),
    install() {
      const done = this.cli('install');
      assert.equal(done.status, 0, done.stderr);
    },
    readConfig: () => fs.readFileSync(configFile, 'latin1'),
    records() {
      const file = path.join(logFolder, 'push.jsonl');
      return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
    },
    /** A repository with one commit on `work`, and an empty bare remote named origin. */
    repository(name = 'project') {
      const folder = at(name);
      git(root, 'init', '-q', '--bare', at(`${name}-remote.git`));
      git(root, 'init', '-q', '-b', 'work', folder);
      git(folder, 'remote', 'add', 'origin', at(`${name}-remote.git`));
      git(folder, 'commit', '-q', '--allow-empty', '-m', 'first');
      return folder;
    },
    push: (cwd, args, extra = {}) => run('git', ['push', '-q', ...args], { cwd, extra: { ...claude, ...extra } }),
  };
}

/** A repository hook that keeps what it was given in `file` and ends with the code in OWN_EXIT. */
export function writeOwnHook(folder, file) {
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'pre-push'), `#!/bin/sh\n{ echo "$1"; cat; } > '${file}'\nexit "\${OWN_EXIT:-0}"\n`, { mode: 0o755 });
}
