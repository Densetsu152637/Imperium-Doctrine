import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_CHARS } from '../../scripts/hooks/subagent-start.mjs';
import { checkoutLine } from '../../scripts/hooks/lib/start-checkout.mjs';
import { makeTmp, rmTmp, runHookScript } from './helpers.mjs';

function setup() {
  const root = makeTmp();
  const git = (dir, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' }).trim();
  const origin = path.join(root, 'origin');
  const clone = path.join(root, 'clone');
  fs.mkdirSync(origin);
  git(origin, 'init', '-q', '-b', 'main');
  git(origin, 'commit', '-qm', 'a', '--allow-empty');
  git(root, 'clone', '-q', origin, clone);
  const head = () => git(clone, 'rev-parse', 'HEAD').slice(0, 8);
  return { root, origin, clone, git, head };
}

describe('leaf start checkout line', () => {
  test('the start text states branch, HEAD and ahead/behind: current, behind, detached, worktree, no remote', () => {
    const { root, origin, clone, git, head } = setup();
    const line = (dir) => checkoutLine(dir).split(': ').slice(1).join(': ');
    assert.equal(line(clone), `branch main at ${head()}, 0 ahead and 0 behind origin/main as of the last fetch; this may be stale.`);
    git(origin, 'commit', '-qm', 'b', '--allow-empty');
    git(clone, 'fetch', '-q');
    git(clone, 'commit', '-qm', 'c', '--allow-empty');
    git(clone, 'commit', '-qm', 'd', '--allow-empty');
    assert.equal(line(clone), `branch main at ${head()}, 2 ahead and 1 behind origin/main as of the last fetch; this may be stale.`);
    git(clone, 'pack-refs', '--all');
    const tree = path.join(root, 'tree');
    git(clone, 'worktree', 'add', '-q', '-b', 'side', tree);
    assert.equal(line(tree), `branch side at ${head()}, no upstream to compare; this may be stale.`);
    git(clone, 'checkout', '-q', '--detach');
    assert.equal(line(clone), `detached HEAD at ${head()}; this may be stale.`);
    assert.match(line(origin), /^branch main at [0-9a-f]{8}, no upstream to compare/);
    const r = runHookScript('subagent-start', { session_id: 's1', cwd: clone, hook_event_name: 'SubagentStart', agent_id: 'a1', agent_type: 'doctrine:implementer' });
    const text = r.json.hookSpecificOutput.additionalContext;
    assert.ok(text.endsWith(checkoutLine(clone)), text.slice(-200));
    assert.ok(text.length <= MAX_CHARS);
    rmTmp(root);
  });

  test('silent outside a repository', () => {
    const dir = makeTmp();
    assert.equal(checkoutLine(dir), '');
    assert.equal(checkoutLine(''), '');
    rmTmp(dir);
  });
});
