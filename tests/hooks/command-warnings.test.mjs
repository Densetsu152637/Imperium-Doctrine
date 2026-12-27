import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { fixedTmpWrite } from '../../scripts/hooks/lib/command-warnings.mjs';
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
});
