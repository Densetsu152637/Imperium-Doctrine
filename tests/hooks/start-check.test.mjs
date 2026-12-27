// Scripts must run when started through a linked folder, and Git writes must ignore a location inherited from a hook.
import '../sandbox-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withoutGitLocation } from '../../scripts/hooks/lib/hook-io.mjs';

const repo = resolve(fileURLToPath(new URL('../..', import.meta.url)));

test('no script decides that it was started by comparing unresolved paths', () => {
  const files = execFileSync('git', ['ls-files', '-z', '--', '*.mjs', ':!tests'], { cwd: repo, encoding: 'utf8' }).split('\0').filter(Boolean);
  const unresolved = files.filter((file) => readFileSync(join(repo, file), 'utf8').split('\n')
    .some((line) => line.includes('process.argv[1]') && line.includes('import.meta.url') && !line.includes('realpath')));
  assert.deepEqual(unresolved, []);
});

test('a script started through a linked folder runs', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'start-check-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  symlinkSync(join(repo, 'scripts'), join(dir, 'linked'), 'junction');
  const result = spawnSync(process.execPath, [join(dir, 'linked', 'agent-models.mjs'), '--unknown'], { encoding: 'utf8' });
  assert.equal(result.status, 2, result.stdout + result.stderr);
});

test('withoutGitLocation drops what points Git elsewhere and keeps the rest', () => {
  const env = { GIT_DIR: 'a', git_work_tree: 'b', GIT_INDEX_FILE: 'c', GIT_SSH_COMMAND: 'ssh', PATH: 'p' };
  assert.deepEqual(withoutGitLocation(env), { GIT_SSH_COMMAND: 'ssh', PATH: 'p' });
});
