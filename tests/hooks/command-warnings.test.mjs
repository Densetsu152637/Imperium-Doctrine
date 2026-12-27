import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { commandWarnings, fixedTmpWrite } from '../../scripts/hooks/lib/command-warnings.mjs';
import { makeTmp, rmTmp, runHookScript } from './helpers.mjs';

const hook = (command, cwd) => runHookScript('context-hint', { hook_event_name: 'PreToolUse', tool_name: 'Bash', session_id: 's1', cwd, tool_input: { command } })
  .json?.hookSpecificOutput?.additionalContext ?? '';

describe('command warnings', () => {
  test('a write to a fixed name directly in /tmp warns through the shell hook', () => {
    for (const command of ['ls > /tmp/out.txt', 'make 2>/tmp/err.log', 'echo a >> "/tmp/notes"', 'ls | tee -a /tmp/out', 'curl -s x -o /tmp/page.html', 'cp a.txt /tmp/a.txt && ls']) {
      assert.ok(fixedTmpWrite(command), command);
    }
    const dir = makeTmp();
    assert.match(hook('ls > /tmp/out.txt', dir), /writes \/tmp\/out\.txt, .*scratch folder/);
    rmTmp(dir);
  });

  test('mktemp, reads, variable and scratch paths and quoted text stay silent', () => {
    for (const command of ['f=$(mktemp /tmp/x.XXXXXX)', 'cat /tmp/out.txt', 'sort < /tmp/in', 'cp /tmp/a.txt .', 'ls > /tmp/run-$$.log',
      'ls > /tmp/claude/s/scratchpad/out', 'ls > "$SCRATCH/out"', 'echo "run ls > /tmp/out.txt"', 'cat > notes <<EOF\nls > /tmp/out\nEOF\n', 'grep -o /tmp/x log']) {
      assert.equal(fixedTmpWrite(command), '', command);
    }
    const dir = makeTmp();
    assert.equal(hook('cat /tmp/out.txt', dir), '');
    rmTmp(dir);
  });

  test('a commit of conflict markers warns; a quoted marker in a document and a clean commit do not', () => {
    const dir = makeTmp();
    const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' });
    git('init', '-q');
    fs.writeFileSync(path.join(dir, 'a.txt'), 'a\n');
    git('add', 'a.txt');
    git('commit', '-qm', 'a');
    const warned = (command, cwd = dir) => commandWarnings({ tool_name: 'Bash', cwd, tool_input: { command } }).join('');
    fs.writeFileSync(path.join(dir, 'doc.md'), 'Git writes `<<<<<<< HEAD` lines.\n\n<<<<<<< yours\n');
    git('add', 'doc.md');
    assert.equal(warned('git commit -m doc'), '');
    fs.writeFileSync(path.join(dir, 'a.txt'), '<<<<<<< HEAD\nb\n=======\nc\n>>>>>>> other\n');
    assert.equal(warned('git commit -m doc'), '', 'not staged');
    assert.match(warned('git commit -am x'), /about to be committed: a\.txt\./);
    assert.match(warned('git add a.txt && git commit -m x'), /a\.txt/);
    git('add', 'a.txt');
    assert.match(hook(`git -C "${dir.replace(/\\/g, '/')}" commit -m x`, path.dirname(dir)), /a\.txt/);
    assert.equal(warned('git status'), '');
    rmTmp(dir);
  });
});
