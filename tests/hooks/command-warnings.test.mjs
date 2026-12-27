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
    for (const command of ['ls > /tmp/out.txt', 'make 2>/tmp/err.log', 'echo a >> "/tmp/notes"', 'ls | tee -a /tmp/out', 'curl -s x -o /tmp/page.html', 'cp a.txt /tmp/a.txt && ls', 'echo "$a" > /tmp/x && cat "$b"', "echo 'a b' >/tmp/x", '[[ -n $a ]] > /tmp/x']) {
      assert.ok(fixedTmpWrite(command), command);
    }
    const dir = makeTmp();
    assert.match(hook('ls > /tmp/out.txt', dir), /writes \/tmp\/out\.txt, .*scratch folder/);
    rmTmp(dir);
  });

  test('mktemp, reads, variable and scratch paths and quoted text stay silent', () => {
    for (const command of ['f=$(mktemp /tmp/x.XXXXXX)', 'cat /tmp/out.txt', 'sort < /tmp/in', 'cp /tmp/a.txt .', 'ls > /tmp/run-$$.log',
      'ls > /tmp/claude/s/scratchpad/out', 'ls > "$SCRATCH/out"', 'echo "run ls > /tmp/out.txt"', 'cat > notes <<EOF\nls > /tmp/out\nEOF\n', 'grep -o /tmp/x log', 'grep ">/tmp/x" f', '[[ a > /tmp/b ]]', 'if [[ -n x && a > /tmp/b ]]; then :; fi', '(( a > /tmp/b ))', 'ls > /tmp/$(date +%s)']) {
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

  test('only files this commit takes, and no quoted markers in a document code block', () => {
    const dir = makeTmp();
    const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8', stdio: 'pipe' });
    const write = (name, text) => fs.writeFileSync(path.join(dir, name), text);
    const marks = '<<<<<<< HEAD\nb\n=======\nc\n>>>>>>> other\n';
    const warned = (command) => commandWarnings({ tool_name: 'Bash', cwd: dir, tool_input: { command } }).join('');
    git('init', '-q');
    for (const name of ['a.txt', 'other.txt', 'doc.md']) write(name, 'a\n');
    git('add', '.');
    git('commit', '-qm', 'a');
    write('other.txt', marks);
    write('a.txt', 'b\n');
    assert.equal(warned('git add a.txt && git commit -m x'), '', 'unrelated unstaged file');
    assert.equal(warned('git commit -m x a.txt'), '');
    assert.equal(warned('git add -n . && git commit -m x'), '');
    for (const unsure of ['git add -A', 'git add .', 'git add -u', 'git add "*.txt"']) {
      assert.equal(warned(`${unsure} && git commit -m x`), '', unsure);
    }
    assert.match(warned('git add other.txt && git commit -m x'), /other\.txt/);
    write('big.js', `${marks}${'x'.repeat(1024 * 1024)}`);
    assert.equal(warned('git add big.js && git commit -m x'), '', 'over the size limit');
    write('new.js', marks);
    assert.match(warned('git add new.js && git commit -m "-a new"'), /committed: new\.js\./);
    write('doc.md', `# Conflicts\n\n\`\`\`text\n${marks}\`\`\`\n`);
    git('add', 'doc.md');
    assert.equal(warned('git commit -m doc'), '', 'quoted in a code block');
    assert.equal(warned('git add doc.md && git commit -m doc'), '');
    write('guide.md', `~~~\n${marks}~~~\n`);
    assert.equal(warned('git add guide.md && git commit -m doc'), '', 'untracked document');
    write('doc.md', `# Conflicts\n\n${marks}`);
    git('add', 'doc.md');
    assert.match(warned('git commit -m doc'), /doc\.md/);
    write('doc.md', 'fixed\n');
    assert.equal(warned('git add doc.md && git commit -m doc'), '', 're-added after the fix');
    const trace = path.join(dir, '.git', 'trace');
    for (const command of ['git commit -m doc', 'git add new.js a.txt && git commit -m x', 'git commit -am x']) {
      fs.rmSync(trace, { force: true });
      process.env.GIT_TRACE = trace;
      warned(command);
      delete process.env.GIT_TRACE;
      assert.equal(fs.readFileSync(trace, 'utf8').split('built-in: git').length - 1, 1, command);
    }
    rmTmp(dir);
  });
});
