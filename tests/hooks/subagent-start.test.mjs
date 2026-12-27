import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_CHARS, compactEntrance } from '../../scripts/hooks/subagent-start.mjs';
import { REPO_ROOT, makeTmp, rmTmp, runHookScript } from './helpers.mjs';

// Input and output shapes follow the hooks reference (SubagentStart input: agent_id, agent_type;
// output: hookSpecificOutput.hookEventName "SubagentStart" + additionalContext).
const start = (agentType, env = {}) => runHookScript('subagent-start', {
  session_id: 's1', transcript_path: '/tmp/s1.jsonl', cwd: REPO_ROOT, hook_event_name: 'SubagentStart', agent_id: 'a1', agent_type: agentType,
}, env);
const ctx = (r) => r.json?.hookSpecificOutput?.additionalContext ?? '';

describe('subagent-start', () => {
  test('a plugin agent gets the leaf entrance in full, under the cap', () => {
    const r = start('doctrine:implementer');
    assert.equal(r.status, 0);
    assert.equal(r.json?.hookSpecificOutput?.hookEventName, 'SubagentStart');
    const text = ctx(r);
    const leaf = fs.readFileSync(path.join(REPO_ROOT, 'workflows', 'AGENTS.leaf.md'), 'utf8').replace(/\r\n/g, '\n').trim();
    assert.ok(text.includes(compactEntrance(leaf)), 'entrance injected whole');
    assert.match(text, /### Leaf\n/);
    assert.match(text, /The SubagentStart hook injects this section/);
    assert.doesNotMatch(text, /### Root|### Dispatch and agents|IMPERIUM\.md/);
    assert.match(text, /doctrine:implementer/);
    assert.ok(text.length < MAX_CHARS, `${text.length} characters`);
    assert.ok(MAX_CHARS <= 9500);
  });

  test('compacting drops only layout: every rule line and every link target stays', () => {
    const leaf = fs.readFileSync(path.join(REPO_ROOT, 'workflows', 'AGENTS.leaf.md'), 'utf8').replace(/\r\n/g, '\n').trim();
    const compact = compactEntrance(leaf);
    for (const [, url] of leaf.matchAll(/\]\(([^)]+)\)/g)) assert.ok(compact.includes(`](${url})`), url);
    const plain = (s) => s.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
    for (const line of plain(leaf).split('\n').slice(3)) {
      const bare = line.replace(/<a id="[^"]*"><\/a>/g, '').replace(/^\| | \|$/g, '');
      if (!/^\|[-| ]+\|$/.test(line)) assert.ok(plain(compact).includes(bare), line);
    }
  });

  test('every shipped agent gets the whole entrance under 9,500 characters, with room for a long install path', () => {
    const leaf = fs.readFileSync(path.join(REPO_ROOT, 'workflows', 'AGENTS.leaf.md'), 'utf8').replace(/\r\n/g, '\n').trim();
    for (const f of fs.readdirSync(path.join(REPO_ROOT, 'agents')).filter((x) => x.endsWith('.md'))) {
      const text = ctx(start(`doctrine:${f.slice(0, -3)}`));
      assert.ok(text.length > 0 && text.length < 9500, `${f}: ${text.length}`);
      // A silent fallback to the pointer would still pass the length check, so require the full text.
      assert.ok(text.includes(compactEntrance(leaf)), `${f}: the entrance fell back to a pointer`);
      // The real install path is longer than this checkout's; keep room for one of 120 characters
      // wherever the path appears.
      const root = REPO_ROOT.split(path.sep).join('/');
      const uses = text.split(root).length - 1 + (root === REPO_ROOT ? 0 : text.split(REPO_ROOT).length - 1);
      const longer = text.length + uses * Math.max(0, 120 - REPO_ROOT.length);
      assert.ok(longer < 9500, `${f}: ${longer} with a 120-character install path`);
    }
  });

  test('other agent types get nothing', () => {
    for (const t of ['general-purpose', 'Explore', 'other:implementer', 'doctrine:', 'doctrine:Bad Name', '']) {
      assert.equal(start(t).stdout, '', t);
    }
  });

  test('other events get nothing', () => {
    const r = runHookScript('subagent-start', { hook_event_name: 'SessionStart', agent_id: 'a1', agent_type: 'doctrine:critic' });
    assert.equal(r.stdout, '');
  });

  test('an older workflow override still injects its entrance without Claude adapter controls', () => {
    const tmp = makeTmp();
    try {
      fs.mkdirSync(path.join(tmp, 'workflows'));
      fs.mkdirSync(path.join(tmp, 'hosts'));
      fs.writeFileSync(path.join(tmp, 'workflows', 'AGENTS.leaf.md'), '# Old workflow entrance');
      fs.writeFileSync(path.join(tmp, 'hosts', 'claude-code.md'), '# Claude\n\n### Loading\n\nOld adapter only');
      const text = ctx(start('doctrine:critic', { CLAUDE_PLUGIN_OPTION_WORKFLOWDIR: tmp }));
      assert.match(text, /# Old workflow entrance/);
      assert.doesNotMatch(text, /Claude leaf controls|Old adapter only/);
    } finally {
      rmTmp(tmp);
    }
  });

  test('an oversized entrance becomes a pointer; an unreadable one a read instruction', () => {
    const tmp = makeTmp();
    try {
      fs.mkdirSync(path.join(tmp, 'workflows'));
      fs.writeFileSync(path.join(tmp, 'workflows', 'AGENTS.leaf.md'), `# Leaf\n\n${'rule line\n'.repeat(2000)}`);
      const big = ctx(start('doctrine:critic', { CLAUDE_PLUGIN_OPTION_WORKFLOWDIR: tmp }));
      assert.match(big, /too large to inject/);
      assert.ok(big.length < 1000);
      const none = ctx(start('doctrine:critic', { CLAUDE_PLUGIN_OPTION_WORKFLOWDIR: path.join(tmp, 'missing') }));
      assert.match(none, /could not be read/);
    } finally {
      rmTmp(tmp);
    }
  });

  test('garbage input fails open', () => {
    for (const g of ['', 'not json', '{', '[]', 'null', '{"agent_type":']) {
      const r = runHookScript('subagent-start', g);
      assert.equal(r.status, 0);
      assert.equal(r.stdout, '');
    }
  });
});
