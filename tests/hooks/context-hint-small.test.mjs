import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { handleHint } from '../../scripts/hooks/context-hint.mjs';
import { makeTmp, rmTmp } from './helpers.mjs';

const tmp = makeTmp('doctrine-hint-small-');
after(() => rmTmp(tmp));
fs.writeFileSync(path.join(tmp, 'notes.md'), 'a few lines\n');
fs.writeFileSync(path.join(tmp, 'run.log'), 'ok\n');
fs.writeFileSync(path.join(tmp, 'big.md'), 'x'.repeat(100 * 1024));

const hinted = (command, tool = 'Bash') => Boolean(handleHint({ hook_event_name: 'PreToolUse', tool_name: tool, cwd: tmp, tool_input: { command } }, {}, 'claude')
  ?.hookSpecificOutput.additionalContext.includes('looks like a large read'));

describe('no large read hint for a command with a few lines of output', () => {
  for (const command of [
    'cat notes.md 2>/dev/null',
    'cat run.log && echo done',
    'cat notes.md run.log',
    'cat missing-dir-notes.md\necho done',
    "cat > new.md <<'EOF'\ntext\nEOF",
    'gh pr checks 269 --repo owner/name',
  ]) test(command.split('\n')[0], () => assert.equal(hinted(command), false));
  test('large or unknown files still get it', () => {
    for (const command of ['cat big.md notes.md && echo done', 'cat other.log && echo done', 'cat *.md && echo done', 'cat first.txt second.txt']) assert.equal(hinted(command), true, command);
  });
});
