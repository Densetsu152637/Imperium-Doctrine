// Everything that can go wrong with the watch lets the push pass, quietly, with the repository's own hook still run.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { USER_CONFIG, makeSandbox, tooOld, writeOwnHook } from './sandbox.mjs';

function installed(t) {
  const box = makeSandbox(t);
  box.install();
  const project = box.repository();
  writeOwnHook(path.join(project, '.git', 'hooks'), box.at('own.txt'));
  return { box, project, hook: path.join(box.data, 'push-watch', 'hook') };
}

const replaceJudge = (text) => ({ hook }) => fs.writeFileSync(path.join(hook, 'judge.mjs'), text);
const replaceLauncher = (text) => ({ hook }) => fs.writeFileSync(path.join(hook, 'launch.sh'), text);

describe('a push passes', { skip: tooOld }, () => {
  const faults = [
    ['when the plugin data folder is gone', ({ box }) => fs.rmSync(box.data, { recursive: true })],
    ['when the plugin data folder was moved', ({ box }) => fs.renameSync(box.data, box.at('moved'))],
    ['when only the hook files are gone', ({ hook }) => fs.rmSync(hook, { recursive: true })],
    ['when the judge is gone', ({ hook }) => fs.rmSync(path.join(hook, 'judge.mjs'))],
    ['when part of the judge is gone', ({ hook }) => fs.rmSync(path.join(hook, 'rules.mjs'))],
    ['when the judge ends with an error', replaceJudge('console.error("broken"); process.exit(1);')],
    ['when the judge is killed', replaceJudge('process.kill(process.pid, "SIGKILL");')],
    ['when the judge does not parse', replaceJudge('(')],
    ['when the launcher ends with an error', replaceLauncher('echo broken >&2; exit 9\n')],
    ['when the launcher does not parse', replaceLauncher('if (\n')],
    ['when the log cannot be written', ({ box }) => fs.writeFileSync(box.logFolder, 'a file where the folder belongs')],
    ['when the log file cannot be opened', ({ box }) => fs.mkdirSync(path.join(box.logFolder, 'push.jsonl'), { recursive: true })],
    ['when the grants are not a folder', ({ box }) => fs.writeFileSync(path.join(box.data, 'push-watch', 'grants'), '')],
  ];
  for (const [name, breakIt] of faults) {
    test(name, (t) => {
      const scene = installed(t);
      const { box, project } = scene;
      breakIt(scene);
      const done = box.push(project, ['--force', 'origin', 'work:main']);
      assert.deepEqual([done.status, done.stderr], [0, '']);
      assert.match(fs.readFileSync(box.at('own.txt'), 'utf8'), /^origin\nrefs\/heads\/work [0-9a-f]{40} refs\/heads\/main 0{40}\n$/);
      assert.notEqual(box.push(project, ['origin', 'work:other'], { OWN_EXIT: '1' }).status, 0, 'the own hook may still refuse');
    });
  }

  test('without Node', (t) => {
    const { box, project, hook } = installed(t);
    fs.writeFileSync(path.join(hook, 'node-path'), `${box.at('no-such-node')}\n`);
    // A `node` that is not one stands in for a computer without it, whatever this computer has on its path.
    fs.mkdirSync(box.at('bin'));
    fs.writeFileSync(box.at('bin', 'node'), '#!/bin/sh\nexit 127\n', { mode: 0o755 });
    const pathName = Object.keys(box.env).find((name) => name.toUpperCase() === 'PATH');
    const done = box.push(project, ['origin', 'work'], { [pathName]: `${box.at('bin')}${path.delimiter}${box.env[pathName]}` });
    assert.deepEqual([done.status, done.stderr], [0, '']);
    assert.equal(fs.existsSync(box.at('own.txt')), true);
  });

  test('when the judge hangs: after a few seconds, and the judge is ended', (t) => {
    const { box, project, hook } = installed(t);
    const file = JSON.stringify(box.at('pid.txt'));
    fs.writeFileSync(path.join(hook, 'judge.mjs'), `import fs from 'node:fs'; fs.writeFileSync(${file}, String(process.pid)); for (;;);`);
    const begun = Date.now();
    const done = box.push(project, ['origin', 'work']);
    const seconds = (Date.now() - begun) / 1000;
    assert.deepEqual([done.status, done.stderr], [0, '']);
    assert.ok(seconds >= 5 && seconds < 20, `${seconds} s`);
    assert.equal(fs.existsSync(box.at('own.txt')), true);
    const judge = Number(fs.readFileSync(box.at('pid.txt'), 'utf8'));
    assert.throws(() => process.kill(judge, 0), { code: 'ESRCH' });
  });

  test('and is still logged when the caller has Node options of its own', (t) => {
    const { box, project } = installed(t);
    const done = box.push(project, ['origin', 'work'], { NODE_OPTIONS: '--require ./no-such-file.cjs' });
    assert.deepEqual([done.status, done.stderr], [0, '']);
    assert.equal(box.records().length, 1);
  });

  test('whatever the settings: no variable, setting or file makes the watch refuse', (t) => {
    const { box, project, hook } = installed(t);
    for (const name of ['enforce', 'mode', 'config.json']) fs.writeFileSync(path.join(hook, '..', name), 'enforce');
    box.git(project, 'config', 'doctrine.push', 'enforce');
    box.git(project, 'config', 'hook.doctrine-push-watch.mode', 'enforce');
    const extra = { DOCTRINE_PUSH: 'enforce', DOCTRINE_PUSH_WATCH: 'enforce', DOCTRINE_ENFORCE: '1' };
    assert.equal(box.push(project, ['origin', 'work:main'], extra).status, 0);
    assert.equal(box.push(project, ['--delete', 'origin', 'main'], extra).status, 0);
    assert.deepEqual(box.records().map(({ strict }) => strict), ['refuse', 'refuse']);
  });
});

describe('outside Claude', { skip: tooOld }, () => {
  test('the hook starts no program and writes nothing', (t) => {
    const { box, project, hook } = installed(t);
    fs.writeFileSync(path.join(hook, 'launch.sh'), `echo started > '${box.at('started.txt')}'\n`);
    assert.equal(box.run('git', ['push', '-q', 'origin', 'work'], { cwd: project }).status, 0);
    assert.equal(fs.existsSync(box.at('started.txt')), false);
    assert.equal(box.push(project, ['origin', 'work:again']).status, 0);
    assert.equal(fs.existsSync(box.at('started.txt')), true, 'the probe itself works');
  });

  test('an install that stopped before its last step changes nothing for anyone', (t) => {
    const { box, project } = installed(t);
    fs.writeFileSync(box.configFile, USER_CONFIG);
    assert.equal(box.push(project, ['origin', 'work']).status, 0);
    assert.equal(box.records().length, 0);
    box.install();
    assert.equal(box.cli('undo').status, 0);
    assert.equal(box.readConfig(), USER_CONFIG);
  });

  test('other Git commands are not affected by missing hook files', (t) => {
    const { box, project } = installed(t);
    fs.rmSync(box.data, { recursive: true });
    for (const args of [['status'], ['fetch', '-q'], ['commit', '-q', '--allow-empty', '-m', 'x']]) box.git(project, ...args);
  });
});
