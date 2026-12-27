import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { SANDBOX_DATA } from '../sandbox-home.mjs';
import { REPO_ROOT, readJsonl, runHookScript } from './helpers.mjs';

describe('tests never write into the real plugin data', () => {
  test('a hook started without a data folder logs into the throwaway home', () => {
    const file = path.join(SANDBOX_DATA, 'hook-errors.jsonl');
    fs.rmSync(file, { force: true });
    runHookScript('skill-guard', { hook_event_name: 'PreToolUse', tool_name: 'Skill', tool_input: {}, agent_id: 'sandbox-probe' });
    assert.equal(readJsonl(file)[0]?.agent_id, 'sandbox-probe');
  });

  test('every suite entry point loads the throwaway home', () => {
    const tests = path.join(REPO_ROOT, 'tests');
    const entries = fs.readdirSync(tests).filter((d) => fs.existsSync(path.join(tests, d, 'index.js')));
    assert.ok(entries.length > 5);
    for (const d of entries) assert.match(fs.readFileSync(path.join(tests, d, 'index.js'), 'utf8'), /sandbox-home\.mjs/, d);
  });
});

describe('a diagnostic log counts a repeated entry', () => {
  test('the same entry again raises count; another one gets its own line', () => {
    const data = path.join(SANDBOX_DATA, 'repeat');
    const send = (agent_id) => runHookScript('skill-guard', { hook_event_name: 'PreToolUse', tool_name: 'Skill', tool_input: {}, agent_id }, { CLAUDE_PLUGIN_DATA: data });
    for (const agent of ['a', 'a', 'a', 'b', 'a']) send(agent);
    const log = readJsonl(path.join(data, 'hook-errors.jsonl'));
    assert.deepEqual(log.map((r) => [r.agent_id, r.count ?? 1]), [['a', 3], ['b', 1], ['a', 1]]);
    assert.ok(log[0].last_ts >= log[0].ts);
  });
});
