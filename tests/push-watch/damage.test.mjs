// Files of the watch that exist but cannot be read, or hold rubbish: every Git command still works, for everyone.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeSandbox, tooOld, writeOwnHook } from './sandbox.mjs';

const onWindows = process.platform === 'win32';
const readsAnything = !onWindows && process.getuid() === 0 && 'root can read every file';

function icacls(...args) {
  const done = spawnSync('icacls.exe', args, { encoding: 'utf8' });
  assert.equal(done.status, 0, done.stdout + done.stderr);
}

/**
 * Take away the right to read a file or folder. False, with the test marked skipped, where Windows reads it anyway, as for
 * an elevated administrator on a hosted runner: decided by trying. Everywhere else a denial that does not hold fails.
 */
function denyAccess(t, { giveBack }, target) {
  const mode = fs.statSync(target).mode;
  const user = os.userInfo().username;
  if (onWindows) icacls(target, '/deny', `${user}:${fs.statSync(target).isDirectory() ? '(OI)(CI)' : ''}(RX)`);
  else fs.chmodSync(target, 0);
  giveBack.push(() => (onWindows ? icacls(target, '/remove:d', user) : fs.chmodSync(target, mode)));
  const read = () => (fs.statSync(target).isDirectory() ? fs.readdirSync(target) : fs.readFileSync(target));
  if (onWindows) {
    try {
      read();
      t.skip(`Windows still reads ${path.basename(target)} despite the deny entry (an elevated account): the denial cannot be produced here`);
      return false;
    } catch {
      return true;
    }
  }
  assert.throws(read, 'the access is really denied');
  return true;
}

function scene(t) {
  // Registered before the sandbox: its cleanup needs the access back.
  const giveBack = [];
  t.after(() => giveBack.forEach((restore) => restore()));
  const box = makeSandbox(t);
  box.install();
  const project = box.repository();
  writeOwnHook(path.join(project, '.git', 'hooks'), box.at('own.txt'));
  const folder = path.join(box.data, 'push-watch');
  const files = fs.readdirSync(folder, { recursive: true }).map((name) => path.join(folder, name)).filter((file) => fs.statSync(file).isFile());
  return { box, project, files, giveBack };
}

let branches = 0;

function gitStillWorks({ box, project }, name) {
  for (const [who, extra] of [['Claude', box.claude], ['anyone else', {}]]) {
    for (const args of [['status'], ['log', '-1'], ['push', '-q', 'origin', `work:b${branches += 1}`]]) {
      const done = box.run('git', args, { cwd: project, extra });
      assert.deepEqual([done.status, done.stderr], [0, ''], `git ${args[0]} by ${who}: ${name}`);
    }
    assert.match(fs.readFileSync(box.at('own.txt'), 'utf8'), /^origin\nrefs\/heads\/work /, 'the own hook ran with its input');
    fs.rmSync(box.at('own.txt'));
  }
}

describe('Git works for everyone', { skip: tooOld }, () => {
  test('when the plugin data folder may not be read', { skip: readsAnything }, (t) => {
    const place = scene(t);
    if (!denyAccess(t, place, place.box.data)) return;
    gitStillWorks(place, 'data folder');
    assert.match(place.box.cli('status').stdout, /installed: yes[^]*hook files: missing or of another version/);
  });

  test('when no file of the watch may be read', { skip: readsAnything }, (t) => {
    const place = scene(t);
    for (const file of place.files) if (!denyAccess(t, place, file)) return;
    gitStillWorks(place, 'files');
  });

  const contents = [['is empty', ''], ['holds NUL bytes', Buffer.alloc(300)], ['holds text that is no code or setting', '[(\n"']];
  for (const [name, content] of contents) {
    test(`when an installed file ${name}`, (t) => {
      const place = scene(t);
      assert.ok(place.files.length >= 9, 'every installed file is tried');
      for (const file of place.files) {
        const before = fs.readFileSync(file);
        fs.writeFileSync(file, content);
        gitStillWorks(place, path.basename(file));
        fs.writeFileSync(file, before);
      }
      const logged = place.box.records().length;
      gitStillWorks(place, 'repaired');
      assert.equal(place.box.records().length, logged + 1, 'the watch itself works');
    });
  }

  test('undo takes the entry out even when the data folder may not be read, and names what is left', { skip: readsAnything }, (t) => {
    const place = scene(t);
    const { box } = place;
    if (!denyAccess(t, place, box.data)) return;
    const undone = box.cli('undo');
    assert.equal(undone.status, 1);
    assert.match(undone.stdout, /the entry is out of/);
    assert.match(undone.stdout, /could not be removed/);
    assert.doesNotMatch(box.readConfig(), /push-watch/);
    gitStillWorks(place, 'after undo');
  });
});
