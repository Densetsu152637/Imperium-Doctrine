// Install, status and undo on a throwaway global configuration.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runsConfiguredHooks } from '../../scripts/push-watch/git-config.mjs';
import { USER_CONFIG, makeSandbox, tooOld } from './sandbox.mjs';

const toLatin1 = (text) => Buffer.from(text, 'utf8').toString('latin1');

/** The hook definition, written out by hand: a second opinion on what install renders. */
function entryOf(box) {
  const launcher = `'${`${box.data}/push-watch/hook/launch.sh`.replaceAll("'", "'\\''")}'`;
  const command = `f() { if [ -n "$CLAUDECODE" ] && [ -f ${launcher} ]; then sh ${launcher} "$@" >/dev/null 2>&1; fi; :; }; f`;
  const quoted = command.replaceAll('\\', '\\\\').replaceAll('"', '\\"');
  return toLatin1(`[hook "doctrine-push-watch"]\n\tcommand = "${quoted}"\n\tevent = pre-push\n`);
}

describe('install and undo', { skip: tooOld }, () => {
  test('show changes nothing and prints exactly the lines install adds', (t) => {
    const box = makeSandbox(t);
    const shown = box.cli('show');
    assert.equal(shown.status, 0, shown.stderr);
    assert.equal(box.readConfig(), USER_CONFIG);
    assert.equal(fs.existsSync(box.data), false);
    box.install();
    const added = box.readConfig().slice(USER_CONFIG.length);
    assert.equal(added, entryOf(box));
    for (const line of Buffer.from(added, 'latin1').toString('utf8').trimEnd().split('\n')) {
      assert.ok(shown.stdout.includes(`    ${line}\n`), line);
    }
  });

  const configs = [
    ['an ordinary file', USER_CONFIG],
    ['no newline at the end', '[user]\n\tname = Tester'],
    ['Windows line ends', '[user]\r\n\tname = Tester\r\n'],
    ['bytes that are not UTF-8', '[user]\n\tname = T\xe9st\xff\n'],
    ['an include section at the end', '[user]\n\tname = Tester\n[include]\n\tpath = other.gitconfig\n'],
    ['a comment at the end', '[user]\n\tname = Tester\n# last'],
    ['an empty file', ''],
  ];
  for (const [name, config] of configs) {
    test(`undo restores every byte: ${name}`, (t) => {
      const box = makeSandbox(t, { config });
      box.install();
      assert.notEqual(box.readConfig(), config);
      const undone = box.cli('undo');
      assert.equal(undone.status, 0, undone.stderr);
      assert.equal(box.readConfig(), config);
      assert.deepEqual(fs.readdirSync(path.join(box.data, 'push-watch')), []);
    });
  }

  test('undo removes a configuration file that install created', (t) => {
    const box = makeSandbox(t, { config: null });
    box.install();
    assert.equal(box.readConfig(), entryOf(box));
    assert.equal(box.cli('undo').status, 0);
    assert.equal(fs.existsSync(box.configFile), false);
  });

  const others = [
    ['a new section', ['config', '--global', 'alias.st', 'status'], `${USER_CONFIG}[alias]\n\tst = status\n`],
    ['a setting that Git puts into the same section', ['config', '--global', 'hook.doctrine-push-watch.enabled', 'false'],
      `${USER_CONFIG}[hook "doctrine-push-watch"]\n\tenabled = false\n`],
    ['another hook', ['config', '--global', 'hook.theirs.command', 'true'], `${USER_CONFIG}[hook "theirs"]\n\tcommand = true\n`],
    ['a change above', ['config', '--global', 'user.name', 'New'], USER_CONFIG.replace('Tester', 'New')],
  ];
  for (const [name, args, expected] of others) {
    test(`undo keeps what others added since: ${name}`, (t) => {
      const box = makeSandbox(t);
      box.install();
      box.git(box.root, ...args);
      assert.equal(box.cli('undo').status, 0);
      assert.equal(box.readConfig(), expected);
    });
  }

  test('undo keeps comments and sections written after the entry', (t) => {
    const box = makeSandbox(t);
    box.install();
    fs.appendFileSync(box.configFile, '# mine\n[alias]\n\tst = status\n');
    assert.equal(box.cli('undo').status, 0);
    assert.equal(box.readConfig(), `${USER_CONFIG}# mine\n[alias]\n\tst = status\n`);
  });

  test('undo keeps the end of a line that install had to finish', (t) => {
    const box = makeSandbox(t, { config: '[user]\n\tname = Tester' });
    box.install();
    fs.appendFileSync(box.configFile, '[alias]\n\tst = status\n');
    assert.equal(box.cli('undo').status, 0);
    assert.equal(box.readConfig(), '[user]\n\tname = Tester\n[alias]\n\tst = status\n');
  });

  test('installing twice adds one entry, repairs the hook files, and undo still restores every byte', (t) => {
    const config = '[user]\n\tname = Tester';
    const box = makeSandbox(t, { config });
    box.install();
    const once = box.readConfig();
    fs.rmSync(path.join(box.data, 'push-watch', 'hook', 'judge.mjs'));
    assert.match(box.cli('status').stdout, /installed: yes[^]*active: yes[^]*hook files: missing or of another version/);
    box.install();
    assert.equal(box.readConfig(), once);
    assert.match(box.cli('status').stdout, /hook files: those of this version/);
    assert.equal(box.cli('undo').status, 0);
    assert.equal(box.readConfig(), config);
  });

  test('status says when the hook is switched off', (t) => {
    const box = makeSandbox(t);
    box.install();
    box.git(box.root, 'config', '--global', 'hook.doctrine-push-watch.enabled', 'false');
    assert.match(box.cli('status').stdout, /installed: yes[^]*active: no/);
  });

  test('install refuses a second configuration file while the first holds the entry', (t) => {
    const box = makeSandbox(t);
    box.install();
    const second = box.at('second.gitconfig');
    fs.writeFileSync(second, USER_CONFIG);
    box.env.GIT_CONFIG_GLOBAL = second;
    const done = box.cli('install');
    assert.equal(done.status, 1);
    assert.match(done.stderr, /Run undo first/);
    assert.match(box.cli('status').stdout, /installed: no[^]*it was installed in /);
    assert.equal(box.cli('undo').status, 0, 'undo goes to the file that install changed');
    assert.equal(box.readConfig(), USER_CONFIG);
    assert.equal(fs.readFileSync(second, 'utf8'), USER_CONFIG);
  });

  test('an entry of another data folder is named as still active, and install does not add a second one', (t) => {
    const box = makeSandbox(t);
    box.install();
    const config = box.readConfig();
    const env = { DOCTRINE_DATA_DIR: box.at('other data') };
    for (const command of ['undo', 'status', 'install']) {
      const done = box.cliWith(env, command);
      assert.equal(done.status, 1, command);
      const said = done.stdout + done.stderr;
      assert.ok(said.includes(box.configFile.replaceAll('/', path.sep)) || said.includes(box.configFile), `${command} names the file: ${said}`);
      assert.ok(said.includes(`${box.data}/push-watch/hook/launch.sh`), `${command} names the path: ${said}`);
      assert.match(said, /still active/);
      assert.doesNotMatch(said, /holds no entry of the push watch/);
      assert.equal(box.readConfig(), config);
    }
    assert.equal(box.cli('undo').status, 0);
    assert.equal(box.readConfig(), USER_CONFIG);
    assert.equal(box.cliWith(env, 'undo').status, 0);
  });

  test('a definition in a file that the configuration includes is found too', (t) => {
    const box = makeSandbox(t, { config: `${USER_CONFIG}[include]\n\tpath = more.gitconfig\n` });
    fs.writeFileSync(box.at('home', 'more.gitconfig'), '[hook "doctrine-push-watch"]\n\tcommand = my-own\n\tevent = pre-push\n');
    const done = box.cli('undo');
    assert.equal(done.status, 1);
    assert.match(done.stdout, /still active[^]*more\.gitconfig[^]*my-own/);
  });

  test('undo leaves no hook without a command, which would stop Git', (t) => {
    const box = makeSandbox(t);
    box.install();
    box.git(box.root, 'config', '--global', '--add', 'hook.doctrine-push-watch.event', 'pre-commit');
    const config = box.readConfig();
    const done = box.cli('undo');
    assert.equal(done.status, 1);
    assert.match(done.stderr, /--remove-section hook\.doctrine-push-watch/);
    assert.equal(box.readConfig(), config);
    box.git(box.root, 'config', '--global', '--remove-section', 'hook.doctrine-push-watch');
    assert.equal(box.readConfig(), USER_CONFIG, 'the named way out works');
    assert.equal(box.cli('undo').status, 0);
  });

  test('the log survives undo, and status says when nothing is installed', (t) => {
    const box = makeSandbox(t);
    box.install();
    fs.mkdirSync(box.logFolder, { recursive: true });
    fs.writeFileSync(path.join(box.logFolder, 'push.jsonl'), '{"schema":"doctrine-push/1","time":"t9","refs":[]}\n');
    assert.equal(box.cli('undo').status, 0);
    assert.match(box.cli('status').stdout, /^installed: no [^]*watch only[^]*log: 1 pushes, last t9/);
    const again = box.cli('undo');
    assert.equal(again.status, 0);
    assert.match(again.stdout, /holds no entry/);
  });

  test('a configuration that another program is changing stays as it is', (t) => {
    const box = makeSandbox(t);
    fs.writeFileSync(`${box.configFile}.lock`, 'theirs');
    const done = box.cli('install');
    assert.equal(done.status, 1);
    assert.match(done.stderr, /another program is changing/);
    assert.equal(box.readConfig(), USER_CONFIG);
    assert.equal(fs.readFileSync(`${box.configFile}.lock`, 'utf8'), 'theirs');
  });

  for (const [name, config] of [['that Git cannot read', '[user\n'], ['whose last line would swallow the entry', '[alias]\n\tx = one \\\n']]) {
    test(`a configuration ${name} is not touched`, (t) => {
      const box = makeSandbox(t, { config });
      const done = box.cli('install');
      assert.equal(done.status, 1, done.stdout);
      assert.match(done.stderr, /The Git configuration was not changed/);
      assert.equal(box.readConfig(), config);
      assert.equal(fs.existsSync(`${box.configFile}.lock`), false);
    });
  }

  test('a linked configuration file stays a link', { skip: process.platform === 'win32' && 'links need rights on Windows' }, (t) => {
    const box = makeSandbox(t);
    fs.renameSync(box.configFile, box.at('dotfiles'));
    fs.symlinkSync(box.at('dotfiles'), box.configFile);
    box.install();
    assert.equal(fs.lstatSync(box.configFile).isSymbolicLink(), true);
    assert.equal(box.cli('undo').status, 0);
    assert.equal(fs.readFileSync(box.at('dotfiles'), 'utf8'), USER_CONFIG);
  });
});

test('the needed Git version', () => {
  const fits = ['2.54.0', '2.54.0.windows.1', '2.56.1.windows.2', '3.0.0', '2.55.0 (Apple Git-200)'];
  const tooEarly = ['2.53.9', '2.9.5', '1.99.0', 'unknown'];
  assert.deepEqual([...fits, ...tooEarly].map(runsConfiguredHooks), [...fits.map(() => true), ...tooEarly.map(() => false)]);
});

test('unknown commands and options change nothing', (t) => {
  const box = makeSandbox(t);
  for (const args of [['enforce'], ['install', '--enforce'], ['toString'], ['undo', '--all']]) {
    const done = box.cli(...args);
    assert.equal(done.status, 2, args.join(' '));
    assert.match(done.stderr, /^usage: /);
  }
  assert.equal(box.readConfig(), USER_CONFIG);
  assert.equal(fs.existsSync(box.data), false);
});
