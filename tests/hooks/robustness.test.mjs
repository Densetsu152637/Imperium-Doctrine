import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { validate } from '../../scripts/hooks/lib/json-schema.mjs';
import { PROCESS_SUBSTITUTION, parseCommands, parseShell } from '../../scripts/hooks/lib/shell-parse.mjs';
import { extractResult, fencedJsonBlocks } from '../../scripts/hooks/lib/result-block.mjs';
import {
  HOOKS_DIR, REPO_ROOT, SCHEMA_FIXTURE, makeTmp, readJsonl, reportWith, rmTmp, runHookScript, validResult,
} from './helpers.mjs';

const SCRIPTS = ['output-trim', 'pursue-ci', 'pre-compact', 'leaf-guard', 'result-gate', 'lesson-capture', 'session-start', 'subagent-start', 'skill-guard'];
const GARBAGE = ['', '   \n', 'not json', '{', '[]', 'null', '123', '"str"', '{"tool_name":', '\u0000\u0001\u0002'];

// The git guard is left out: it denies such input (git-guard-fail-closed.test.mjs).
describe('every advisory hook exits 0 silently on empty or garbage stdin', () => {
  for (const script of SCRIPTS) {
    for (const g of GARBAGE) {
      test(`${script} <- ${JSON.stringify(g)}`, () => {
        const r = runHookScript(script, g);
        assert.equal(r.status, 0);
        assert.equal(r.stdout, '');
      });
    }
  }
  test('an irrelevant event is ignored by every script', () => {
    for (const script of ['git-guard', ...SCRIPTS]) {
      const r = runHookScript(script, { hook_event_name: 'Notification', session_id: 's' });
      assert.equal(r.status, 0, script);
      assert.equal(r.stdout, '', script);
    }
  });
});

describe('root is never denied by leaf-only rules', () => {
  const rootBase = { hook_event_name: 'PreToolUse', session_id: 's1', cwd: REPO_ROOT };
  test('root Agent and Task spawns are allowed', () => {
    for (const tool of ['Agent', 'Task']) assert.equal(runHookScript('leaf-guard', { ...rootBase, tool_name: tool, tool_input: {} }).stdout, '');
  });
  test('root plain pushes are allowed (also with empty or null agent_id)', () => {
    for (const extra of [{}, { agent_id: '' }, { agent_id: null }]) {
      for (const cmd of ['git push', 'git push -u origin main', 'git push --dry-run']) {
        const r = runHookScript('git-guard', { ...rootBase, tool_name: 'Bash', tool_input: { command: cmd }, ...extra });
        assert.equal(r.stdout, '', `${cmd} ${JSON.stringify(extra)}`);
      }
    }
  });
  test('root handbacks are not gated', () => {
    assert.equal(runHookScript('result-gate', { ...rootBase, tool_name: 'SubagentHandback', tool_input: { message: 'x' } }).stdout, '');
  });
});

describe('plugin wiring', () => {
  const hooks = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'hooks', 'hooks.json'), 'utf8')).hooks;
  test('hooks.json uses exec form with CLAUDE_PLUGIN_ROOT and every script exists', () => {
    const cmds = Object.values(hooks).flatMap((groups) => groups.flatMap((g) => g.hooks));
    assert.equal(cmds.length, 28);
    for (const h of cmds) {
      assert.equal(h.type, 'command');
      assert.equal(h.command, 'node');
      const script = path.basename(h.args[0]);
      if (script === 'context-hint.mjs' || script === 'context-output.mjs') {
        assert.deepEqual(h.args.slice(1), ['--host', 'claude']);
      } else {
        assert.ok(h.args.length === 1 || (h.args.length === 3 && ['--part', '--mode'].includes(h.args[1])));
      }
      assert.match(h.args[0], /^\$\{CLAUDE_PLUGIN_ROOT\}\/scripts\/hooks\/[a-z-]+\.mjs$/);
      assert.ok(fs.existsSync(path.join(HOOKS_DIR, path.basename(h.args[0]))), h.args[0]);
    }
  });
  // Without the field Claude Code runs the call when the hook process fails; with it on an advisory hook, one broken
  // file would also stop Read, Edit and Write (hooks/guard-failure.md).
  test('only the git guard and the worker policy block when their process fails', () => {
    const set = Object.entries(hooks).flatMap(([event, groups]) => groups.flatMap((g) => g.hooks
      .filter((h) => 'onFailure' in h)
      .map((h) => [event, path.basename(h.args[0]), h.onFailure])));
    assert.deepEqual(set, [
      ['PreToolUse', 'pursue-policy.mjs', 'block'],
      ['PreToolUse', 'git-guard.mjs', 'block'],
    ]);
  });
  test('matchers follow the design decisions', () => {
    const pick = (ev) => hooks[ev].map((g) => [g.matcher ?? null, path.basename(g.hooks[0].args[0])]);
    assert.deepEqual(pick('PreToolUse'), [
      ['Agent|Task|Workflow|SendMessage|mcp__imperium__start_session|mcp__imperium__send_message', 'pursue-policy.mjs'],
      ['Bash|PowerShell|Monitor', 'git-guard.mjs'],
      ['Agent|Task', 'leaf-guard.mjs'],
      ['SubagentHandback|StructuredOutput', 'result-gate.mjs'],
      ['mcp__imperium__respond_permission|mcp__imperium__answer_questions', 'answer-guard.mjs'],
      ['^(Edit|Write|NotebookEdit|mcp__.*(filesystem|desktop-commander)__(write_file|edit_file|edit_block|move_file|write_pdf))$', 'intake-gate.mjs'],
      ['Skill', 'skill-guard.mjs'],
      ['^(Bash|PowerShell|Read|mcp__filesystem__(read_file|read_text_file|list_directory|search_files))$', 'context-hint.mjs'],
    ]);
    assert.deepEqual(pick('PostToolUse'), [
      ['Agent|mcp__imperium__start_session|mcp__imperium__send_message', 'writer-cap.mjs'],
      ['Bash|PowerShell', 'output-trim.mjs'],
      ['Bash|PowerShell', 'pursue-ci.mjs'],
      ['Read|Grep', 'intake-gate.mjs'],
      ['SubagentHandback', 'lesson-capture.mjs'],
      ['^mcp__filesystem__(read_file|read_text_file|list_directory|search_files)$', 'context-output.mjs'],
    ]);
    assert.deepEqual(pick('UserPromptSubmit'), [[null, 'prompt-reminder.mjs']]);
    assert.deepEqual(pick('Stop'), [[null, 'request-queue.mjs']]);
    assert.deepEqual(pick('PermissionDenied'), [['Agent|Task|SendMessage|mcp__imperium__start_session|mcp__imperium__send_message', 'writer-cap.mjs'], ['Bash|PowerShell', 'output-trim.mjs']]);
    assert.deepEqual(pick('PostToolUseFailure'), [['Bash|PowerShell', 'output-trim.mjs']]);
    assert.equal(hooks.PostToolUseFailure[0].hooks[0].async, true);
    assert.equal(path.basename(hooks.SubagentStart[0].hooks[1].args[0]), 'writer-cap.mjs');
    assert.deepEqual(pick('PreCompact'), [['manual|auto', 'pre-compact.mjs']]);
    assert.deepEqual(pick('SubagentStop'), [[null, 'result-gate.mjs']]);
    assert.deepEqual(pick('SubagentStart'), [['^doctrine:', 'subagent-start.mjs']]);
    assert.deepEqual(pick('SessionStart'), [['startup|resume|clear|compact|fork', 'session-start.mjs']]);
    assert.deepEqual(hooks.SessionStart[0].hooks.map((h) => h.args.slice(1).join(' ')), ['--part persona', '--part ledger', '--part workflow', '--part instructions', '--part skills']);
  });
  test('manifests carry the decided names', () => {
    const plugin = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, '.claude-plugin', 'plugin.json'), 'utf8'));
    const market = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, '.claude-plugin', 'marketplace.json'), 'utf8'));
    assert.equal(plugin.name, 'doctrine');
    assert.equal(plugin.version, '0.24.0');
    assert.equal(plugin.license, 'SEE LICENSE IN LICENSE');
    assert.equal(plugin.userConfig.personality.default, '');
    assert.equal(market.name, 'imperium-doctrine');
    assert.equal(market.plugins[0].name, 'doctrine');
    assert.equal(market.plugins[0].source, './');
  });
});

describe('trace logging', () => {
  test('DOCTRINE_HOOK_TRACE=1 records decisions and is off otherwise', () => {
    const tmp = makeTmp('doctrine-trace-');
    try {
      const input = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'git push --force' }, session_id: 's', cwd: tmp };
      runHookScript('git-guard', input, { CLAUDE_PLUGIN_DATA: tmp });
      assert.deepEqual(readJsonl(path.join(tmp, 'hook-trace.jsonl')), []);
      runHookScript('git-guard', input, { CLAUDE_PLUGIN_DATA: tmp, DOCTRINE_HOOK_TRACE: '1' });
      const rows = readJsonl(path.join(tmp, 'hook-trace.jsonl'));
      assert.equal(rows.length, 1);
      assert.equal(rows[0].hook, 'git-guard');
      assert.equal(rows[0].out.decision, 'deny');
      assert.match(rows[0].out.reason, /DOCTRINE-DENY:force-push/);
    } finally {
      rmTmp(tmp);
    }
  });
});

describe('json-schema validator', () => {
  const schema = JSON.parse(fs.readFileSync(SCHEMA_FIXTURE, 'utf8'));
  const errs = (over) => validate(schema, validResult(over)).errors.join('|');
  test('accepts a valid result and optional extras', () => {
    assert.deepEqual(validate(schema, validResult()), { valid: true, errors: [] });
    assert.ok(validate(schema, validResult({ loading: 'manifest loaded', gaps: ['none'], processes: ['pid 1 stopped'], extra: 1 })).valid);
    assert.ok(validate(schema, validResult({ verdicts: [{ goal: 'g', pass: null, evidence: 'e' }] })).valid);
  });
  test('rejects each class of violation', () => {
    assert.match(errs({ schema: 'other/1' }), /schema/);
    assert.match(errs({ status: 'done' }), /status/);
    assert.match(errs({ verdicts: [] }), /at least 1/);
    assert.match(errs({ verdicts: [{ goal: 'g', pass: 'yes', evidence: 'e' }] }), /pass/);
    assert.match(errs({ commits: ['xyz'] }), /pattern/);
    assert.match(errs({ commits: ['abc123'] }), /pattern/);
    assert.match(errs({ next_action: { action: 'a', owner: 'nobody' } }), /owner/);
    assert.match(errs({ lessons: Array.from({ length: 6 }, () => ({ trigger: 't', lesson: 'l' })) }), /more than 5/);
    assert.match(errs({ lessons: [{ trigger: 't'.repeat(201), lesson: 'l' }] }), /longer than 200/);
    assert.match(errs({ lessons: [{ trigger: 't', lesson: 'l'.repeat(501) }] }), /longer than 500/);
    assert.match(errs({ lessons: [{ trigger: 't', lesson: 'l', evidence: 'e'.repeat(301) }] }), /longer than 300/);
    assert.match(errs({ task_id: 7 }), /expected string/);
    assert.match(validate(schema, []).errors.join('|'), /expected object/);
  });
  test('supports $ref, anyOf, oneOf, not, if/then, additionalProperties, uniqueItems, numbers', () => {
    const s = {
      $defs: { id: { type: 'string', pattern: '^[a-z]+$' } },
      type: 'object',
      properties: {
        a: { $ref: '#/$defs/id' },
        b: { anyOf: [{ type: 'integer' }, { type: 'null' }] },
        c: { oneOf: [{ type: 'string' }, { type: 'string', minLength: 1 }] },
        d: { not: { const: 5 } },
        e: { type: 'array', uniqueItems: true },
        f: { type: 'number', minimum: 1, maximum: 3, multipleOf: 0.5 },
      },
      additionalProperties: false,
      if: { required: ['a'] },
      then: { required: ['b'] },
    };
    assert.ok(validate(s, { a: 'x', b: null, e: [1, 2], f: 2.5 }).valid);
    assert.ok(!validate(s, { a: 'X', b: 1 }).valid, 'ref pattern');
    assert.ok(!validate(s, { a: 'x' }).valid, 'if/then');
    assert.ok(!validate(s, { b: 1.5 }).valid, 'anyOf');
    assert.ok(!validate(s, { c: 'ab' }).valid, 'oneOf matches both');
    assert.ok(!validate(s, { d: 5 }).valid, 'not');
    assert.ok(!validate(s, { e: [1, 1] }).valid, 'uniqueItems');
    assert.ok(!validate(s, { f: 4 }).valid, 'maximum');
    assert.ok(!validate(s, { zzz: 1 }).valid, 'additionalProperties');
  });
});

describe('result block extraction', () => {
  test('finds fenced json blocks; longer fences nest shorter ones', () => {
    const t = 'a\n```js\nx\n```\n````json\n```json\ninner\n```\n{"k":1}\n````\n```json\n{"schema":"doctrine-result/1"}\n```\n';
    assert.equal(fencedJsonBlocks(t).length, 2);
    assert.equal(extractResult(t).found, true);
  });
  test('CRLF text works', () => {
    assert.equal(extractResult(reportWith(validResult()).replace(/\n/g, '\r\n')).found, true);
  });
  test('no block and malformed block are distinguished', () => {
    assert.deepEqual(extractResult('nothing'), { found: false, malformed: null });
    assert.match(extractResult('```json\n{"schema":"doctrine-result/1",}\n```').malformed, /not valid JSON/);
  });
});

describe('shell splitter', () => {
  const words = (s, shell) => parseShell(s, { shell });
  test('splits on separators and keeps quoted text together', () => {
    assert.deepEqual(words('a b && c "d e" ; f | g'), [['a', 'b'], ['c', 'd e'], ['f'], ['g']]);
  });
  test('substitutions become their own commands', () => {
    const cmds = words('echo $(git push -f) "$(git push -g)" `git push -h`').map((c) => c.join(' '));
    for (const want of ['git push -f', 'git push -g', 'git push -h']) assert.ok(cmds.includes(want), want);
  });
  test('single quotes are literal; heredoc bodies and comments are skipped', () => {
    assert.deepEqual(words("echo '$(x) `y`'"), [['echo', '$(x) `y`']]);
    assert.deepEqual(words('cat <<EOF\nline one\nEOF\nnext'), [['cat'], ['next']]);
    assert.deepEqual(words('a # comment ; b\nc'), [['a'], ['c']]);
  });
  test('Windows paths keep backslashes; redirects are dropped', () => {
    assert.deepEqual(words('git -C D:\\x\\y push 2>&1'), [['git', '-C', 'D:\\x\\y', 'push']]);
    assert.deepEqual(words('echo hi > out.txt'), [['echo', 'hi']]);
  });
  test('PowerShell escapes and quote doubling', () => {
    assert.deepEqual(words("git commit -m 'it''s'", 'powershell'), [['git', 'commit', '-m', "it's"]]);
    assert.deepEqual(words('git push `--force', 'powershell'), [['git', 'push', '--force']]);
  });
  test('PowerShell braces separate script-block commands; block comments are skipped', () => {
    assert.deepEqual(words('try { git push } catch { x $_ }', 'powershell'), [['try'], ['git', 'push'], ['catch'], ['x', '$_']]);
    assert.deepEqual(words('<# a\nb #> git push', 'powershell'), [['git', 'push']]);
    assert.deepEqual(words('echo {a}'), [['echo', '{a}']]);
  });
  test('bash ${...} keeps its text and scans its substitutions; $\'...\' escapes are decoded', () => {
    const cmds = words("echo ${x:-'}'$(git push)}").map((c) => c.join(' '));
    assert.ok(cmds.includes('git push'));
    assert.deepEqual(words("$'\\x67it' $'\\101\\u0042'"), [['git', 'AB']]);
  });
  test('PowerShell backtick continuation adds no empty word (LF and CRLF)', () => {
    assert.deepEqual(words('git `\n  push `\r\n  --force', 'powershell'), [['git', 'push', '--force']]);
  });
  test('arithmetic << is a shift; <(...) is a process-substitution word; ( ) <<EOF stands as ")"', () => {
    assert.deepEqual(words('echo $((1<<2))\ngit status').at(-1), ['git', 'status']);
    const [inner, diff] = parseShell('diff <(git log) x');
    assert.deepEqual(inner, ['git', 'log']);
    assert.deepEqual(diff, ['diff', PROCESS_SUBSTITUTION, 'x']);
    const group = parseCommands('(sh) <<EOF\nbody\nEOF').find((c) => c.words[0] === ')');
    assert.deepEqual(group.stdin.map((h) => h.text), ['body']);
  });
  test('parseCommands reports stdin bodies and pipes', () => {
    const [cat, sh] = parseCommands("cat <<'EOF' | sh\nline one\nEOF");
    assert.deepEqual(cat.stdin.map((h) => h.text), ['line one']);
    assert.equal(sh.piped, true);
    assert.equal(cat.piped, false);
    assert.deepEqual(parseCommands("sh <<< 'x y'")[0].stdin, [{ text: 'x y' }]);
    assert.equal(parseCommands('a || b')[1].piped, false);
  });
  test('unterminated input does not throw or hang', () => {
    for (const s of ['echo "abc', "echo 'abc", 'echo $(abc', 'echo `abc', 'cat <<EOF\nabc', '((((', '))))', '\\', 'echo ${x:-$(', "$'\\x", '<# x']) {
      assert.ok(Array.isArray(words(s)), s);
    }
  });
});
