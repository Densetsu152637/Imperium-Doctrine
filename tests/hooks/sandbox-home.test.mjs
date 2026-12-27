import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { SANDBOX_DATA } from '../sandbox-home.mjs';
import { appendCounted, pause } from '../../scripts/hooks/lib/hook-io.mjs';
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

  test('every test file loads it too, so one run on its own writes nowhere else', () => {
    const tests = path.join(REPO_ROOT, 'tests');
    const loads = (file, seen = new Set()) => {
      if (file.endsWith('sandbox-home.mjs')) return true;
      if (seen.has(file)) return false;
      seen.add(file);
      const imports = fs.readFileSync(file, 'utf8').matchAll(/^(?:import\b[^'"]*|\} from )['"](\.{1,2}\/[^'"]+\.mjs)['"]/gm);
      return [...imports].some(([, to]) => loads(path.resolve(path.dirname(file), to), seen));
    };
    const files = fs.readdirSync(tests, { recursive: true }).filter((f) => f.endsWith('.test.mjs'));
    assert.ok(files.length > 50);
    assert.deepEqual(files.filter((f) => !loads(path.join(tests, f))), []);
  });
});

describe('a diagnostic log counts a repeated entry', () => {
  test('an entry another hook appends during a count survives', async (t) => {
    const file = path.join(SANDBOX_DATA, 'parallel', 'gate-misses.jsonl');
    appendCounted(file, { ts: 't1', reason: 'a' });
    const lib = pathToFileURL(path.join(REPO_ROOT, 'scripts', 'hooks', 'lib', 'hook-io.mjs')).href;
    const code = `import(${JSON.stringify(lib)}).then((io) => io.appendCounted(${JSON.stringify(file)}, { ts: 't2', reason: 'b' }))`;
    const read = fs.readSync;
    let other;
    t.mock.method(fs, 'readSync', (...args) => {
      const got = read(...args);
      if (!other) {
        const child = spawn(process.execPath, ['-e', code], { stdio: 'ignore' });
        other = new Promise((done) => child.on('exit', done));
        pause(800); // the other hook is now at the log, between this one's read and write
      }
      return got;
    });
    appendCounted(file, { ts: 't3', reason: 'a' });
    t.mock.restoreAll();
    assert.equal(await other, 0);
    assert.deepEqual(readJsonl(file).map((r) => [r.reason, r.count ?? 1]), [['a', 2], ['b', 1]]);
  });

  test('the same entry again raises count; another one gets its own line', () => {
    const data = path.join(SANDBOX_DATA, 'repeat');
    const send = (agent_id) => runHookScript('skill-guard', { hook_event_name: 'PreToolUse', tool_name: 'Skill', tool_input: {}, agent_id }, { CLAUDE_PLUGIN_DATA: data });
    for (const agent of ['a', 'a', 'a', 'b', 'a']) send(agent);
    const log = readJsonl(path.join(data, 'hook-errors.jsonl'));
    assert.deepEqual(log.map((r) => [r.agent_id, r.count ?? 1]), [['a', 3], ['b', 1], ['a', 1]]);
    assert.ok(log[0].last_ts >= log[0].ts);
  });
});
