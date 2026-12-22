// Lane convention of the docs checker: the optional Lane tag on Role lines, rule 14 (lane purity, ratchet) and
// rule 15 (floor markers, inactive until slice S2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkFloorMarkers, hostSpans, laneOf, laneTag, sectionHash } from '../../scripts/check-docs/lanes.mjs';

const script = resolve(dirname(fileURLToPath(import.meta.url)), '../../scripts/check-docs.mjs');
const BASE = 'tests/lanes-baseline.json';

/** Fixtures carry an empty lane baseline unless they bring one: rule 14 applies where the baseline exists. */
function run(files, extra = []) {
  const root = mkdtempSync(join(tmpdir(), 'check-docs-lanes-'));
  try {
    for (const [name, content] of Object.entries({ [BASE]: { entries: [] }, ...files })) {
      if (content === null) continue;
      const p = join(root, name);
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, typeof content === 'string' ? content : JSON.stringify(content));
    }
    const r = spawnSync(process.execPath, [script, '--root', root, ...extra], { encoding: 'utf8' });
    let written = null;
    try { written = readFileSync(join(root, BASE), 'utf8'); } catch { /* none written */ }
    return { code: r.status, out: r.stdout + r.stderr, written };
  } finally { rmSync(root, { recursive: true, force: true }); }
}

const doc = (lane, extra = '') => `# T\n\nRole: shared.${lane ? ` Lane: ${lane}.` : ''} Load when: testing.\n${extra}`;
const baseline = (...entries) => ({ [BASE]: { entries } });

// ---- the Role line tag ------------------------------------------------

test('lane tag: optional on a Role line, one of core, claude, imperium, codex, antigravity', () => {
  for (const lane of ['core', 'claude', 'imperium', 'codex', 'antigravity', '']) assert.equal(run({ 'workflows/a.md': doc(lane) }).code, 0, lane);
  const bad = run({ 'workflows/a.md': doc('mixed') });
  assert.equal(bad.code, 1);
  assert.match(bad.out, /line 3 must match "Role: .*Lane: \(core\|claude\|imperium\|codex\|antigravity\)\./);
  assert.equal(run({ 'workflows/a.md': '# T\n\nRole: shared. Lane: core.\n' }).code, 1, 'Load when stays required');
});

test('lane tag: a tagged Role line keeps its role word for root-only and leaf checks', () => {
  const rootSkill = '---\nname: r\ndescription: "Root only. Does root things."\n---\n# S\n\nRole: root. Lane: core. Load when: root work.\n';
  const leafIdx = '# Leaf\n\nRole: leaf. Lane: core. Load when: x.\n\n## Leaf index\n\n| Trigger | Load |\n| --- | --- |\n| a | `doctrine:r` |\n';
  const r = run({ 'skills/r/SKILL.md': rootSkill, 'workflows/AGENTS.leaf.md': leafIdx });
  assert.match(r.out, /names root-only skill `doctrine:r` outside a "Never" row/, 'a tagged root skill is still root-only');
  const agent = '---\nname: implementer\ntier: specialist\nmodel: sonnet\ndescription: "Doctrine leaf: does work."\n---\n# A\n\nRole: leaf. Lane: core. Load when: x.\n';
  assert.equal(run({ 'agents/implementer.md': agent }).code, 0, 'a tagged agent body passes the Role: leaf. check');
  const wrong = run({ 'agents/implementer.md': agent.replace('Role: leaf.', 'Role: root.') });
  assert.match(wrong.out, /must carry `Role: leaf\.`/);
});

test('laneTag and laneOf: tag first, then path default, else null', () => {
  assert.equal(laneTag('# T\n\nRole: leaf. Lane: imperium. Load when: x.\n'), 'imperium');
  assert.equal(laneTag('# T\n\nRole: leaf. Load when: x.\n'), null);
  assert.equal(laneTag('---\nname: a\n---\n# T\n\nRole: root. Lane: claude. Load when: x.\n'), 'claude');
  assert.equal(laneOf('skills/a/x.md', '# X\n'), 'core');
  assert.equal(laneOf('skills/a/x.md', '# X\n\nRole: root. Lane: claude. Load when: x.\n'), 'claude');
  assert.equal(laneOf('CLAUDE.md', null), 'claude');
  assert.equal(laneOf('hooks/README.md', null), 'claude');
  assert.equal(laneOf('personalities/yoda.md', '# Y\n'), null);
});

// ---- rule 14: lane purity ----------------------------------------------

test('purity: a host token in core text is an error; a clean core file and a host-lane file pass', () => {
  assert.equal(run({ 'workflows/a.md': doc('core', 'Plain text.\n') }).code, 0);
  const bad = run({ 'workflows/a.md': doc('core', 'Use `SendMessage` here.\n') });
  assert.equal(bad.code, 1);
  assert.match(bad.out, /workflows\/a\.md:4: core text has 1 "SendMessage" \(baseline 0\)/);
  assert.equal(run({ 'workflows/a.md': doc('claude', 'Use `SendMessage` here.\n') }).code, 0, 'a claude-lane file may name host tokens');
  assert.equal(run({ 'workflows/a.md': doc(null, 'Use `SendMessage` here.\n') }).code, 1, 'an untagged file in a core directory is core by path');
  assert.equal(run({ 'personalities/p.md': '# P\n\nUses SendMessage.\n' }).code, 0, 'a path with no lane is not checked');
});

test('purity: every host token is detected, phrases ignoring case, and frontmatter is not scanned', () => {
  for (const t of ['subagent_type', 'SendMessage', 'SubagentHandback', 'TaskStop', 'mcp__x__y', 'hardware_lock', '/hwlock', 'the Skill tool', 'a Plugin Hook', 'spawn_agent', 'context_load', 'respond_permission', 'wait_for_turn']) {
    assert.equal(run({ 'workflows/a.md': doc('core', `Text ${t} more.\n`) }).code, 1, t);
  }
  const fm = '---\nname: a\nsubagent_type: x\n---\n# T\n\nRole: shared. Lane: core. Load when: x.\n';
  assert.equal(run({ 'skills/a/extra.md': fm }).code, 0);
});

test('purity: a (Claude lane) or (Imperium lane) section allows host tokens until the next heading of its level', () => {
  const text = (h) => doc('core', `\n## Dispatch ${h}\n\nUse \`SendMessage\`.\n\n### Sub\n\nAlso \`spawn_agent\`.\n\n## Other\n\nBack to core with \`SendMessage\`.\n`);
  const r = run({ 'workflows/a.md': text('(Claude lane)') });
  assert.equal(r.code, 1);
  assert.match(r.out, /core text has 1 "SendMessage"/);
  assert.doesNotMatch(r.out, /spawn_agent/);
  assert.equal(run({ 'workflows/a.md': text('(Imperium lane)').replace('Back to core with `SendMessage`.', 'Clean.') }).code, 0);
  const fenced = doc('core', '\n```\n## Fake (Claude lane)\n```\n\nUse `SendMessage`.\n');
  assert.equal(run({ 'workflows/a.md': fenced }).code, 1, 'a heading inside a code fence opens no span');
});

test('hostSpans: levels, nesting and fences', () => {
  const lines = ['# T', '## A (Claude lane)', 'x', '### B', 'y', '## C', 'z', '```', '## D (Claude lane)', '```', 'w'];
  assert.deepEqual(hostSpans(lines), [false, true, true, true, true, false, false, false, false, false, false]);
});

test('purity: a core link to a host-lane file or host-lane section is a violation; host entries are the exception', () => {
  const claude = { 'workflows/c.md': doc('claude', '\n## Mechanics (Claude lane)\n\nx\n') };
  const to = (target) => run({ ...claude, 'workflows/a.md': doc('core', `See [it](${target}).\n`), 'CLAUDE.md': '# C\n' });
  assert.match(to('c.md').out, /core text has 1 "link:workflows\/c\.md"/);
  assert.equal(to('../CLAUDE.md').code, 0, 'host entries may be linked');
  const sect = run({ 'workflows/c.md': doc('core', '\n## Mechanics (Claude lane)\n\nx\n'), 'workflows/a.md': doc('core', 'See [it](c.md#mechanics-claude-lane).\n') });
  assert.match(sect.out, /"link:workflows\/c\.md#mechanics-claude-lane"/);
  assert.equal(run({ 'workflows/c.md': doc('core', '\n## Plain\n\nx\n'), 'workflows/a.md': doc('core', 'See [it](c.md#plain).\n') }).code, 0);
  const inSpan = doc('core', '\n## Mechanics (Claude lane)\n\nSee [it](c.md).\n');
  assert.equal(run({ ...claude, 'workflows/a.md': inSpan }).code, 0, 'a host link inside a host-lane section is allowed');
});

test('purity ratchet: the baseline allows its count, and an entry above the count or a count above the entry fails', () => {
  const files = { 'workflows/a.md': doc('core', 'One `SendMessage` and two `SendMessage`.\n') };
  const at = (n) => baseline({ file: 'workflows/a.md', key: 'SendMessage', count: n });
  assert.equal(run({ ...files, ...at(2) }).code, 0);
  assert.match(run({ ...files, ...at(1) }).out, /core text has 2 "SendMessage" \(baseline 1\)/);
  const stale = run({ ...files, ...at(3) });
  assert.equal(stale.code, 1);
  assert.match(stale.out, /lane baseline lists 3 "SendMessage" but core text has 2: lower the entry/);
  const gone = run({ 'workflows/a.md': doc('core', 'Clean.\n'), ...at(1) });
  assert.match(gone.out, /lane baseline lists 1 "SendMessage" but core text has 0/);
  assert.match(run({ ...files, [BASE]: '{ nope' }).out, /invalid JSON/);
});

test('--write-lanes-baseline writes the counts and refuses to raise an entry', () => {
  const files = { 'workflows/a.md': doc('core', 'A `SendMessage` and `SendMessage` and `TaskStop`.\n') };
  const fresh = run({ ...files, [BASE]: null }, ['--write-lanes-baseline']);
  assert.equal(fresh.code, 0, fresh.out);
  assert.deepEqual(JSON.parse(fresh.written).entries, [
    { file: 'workflows/a.md', key: 'SendMessage', count: 2 },
    { file: 'workflows/a.md', key: 'TaskStop', count: 1 },
  ]);
  const shrink = run({ ...files, ...baseline({ file: 'workflows/a.md', key: 'SendMessage', count: 5 }, { file: 'workflows/a.md', key: 'TaskStop', count: 1 }) }, ['--write-lanes-baseline']);
  assert.equal(shrink.code, 0, shrink.out);
  assert.equal(JSON.parse(shrink.written).entries.find((e) => e.key === 'SendMessage').count, 2);
  const grow = run({ ...files, ...baseline({ file: 'workflows/a.md', key: 'SendMessage', count: 1 }) }, ['--write-lanes-baseline']);
  assert.notEqual(grow.code, 0);
  assert.match(grow.out, /may only shrink/);
});

// ---- rule 15: floor markers --------------------------------------------

function fakeRepo(files) {
  const errors = [];
  return { errors, has: (f) => f in files, read: (f) => files[f], add: (level, file, line, msg) => errors.push({ level, file, line, msg }) };
}
const OWNER = '# Owner\n\nRole: shared. Lane: core. Load when: x.\n\n## Scope\n\nA leaf stays inside its owned scope.\n\n## Other\n\nOther text.\n';

test('floor markers: can be disabled explicitly and skip an absent Lane B entry', () => {
  const stale = '# I\n\nA rule. <!-- floor: AGENTS.md#scope 00000000 -->\n';
  const r = fakeRepo({ 'IMPERIUM.md': stale, 'AGENTS.md': OWNER });
  checkFloorMarkers(r, { active: false });
  assert.deepEqual(r.errors, []);
  const none = fakeRepo({ 'AGENTS.md': OWNER });
  checkFloorMarkers(none, { active: true });
  assert.deepEqual(none.errors, []);
});

test('floor markers: a current hash passes; a changed owner section or a missing owner fails with the update hint', () => {
  const sha = sectionHash(OWNER, 'scope');
  assert.match(sha, /^[0-9a-f]{8}$/);
  assert.equal(sectionHash(OWNER, 'nope'), null);
  const entry = (h) => `# I\n\nA rule. <!-- floor: AGENTS.md#scope ${h} -->\n`;
  const ok = fakeRepo({ 'IMPERIUM.md': entry(sha), 'AGENTS.md': OWNER });
  checkFloorMarkers(ok, { active: true });
  assert.deepEqual(ok.errors, []);
  const edited = fakeRepo({ 'IMPERIUM.md': entry(sha), 'AGENTS.md': OWNER.replace('owned scope', 'assigned scope') });
  checkFloorMarkers(edited, { active: true });
  assert.equal(edited.errors.length, 1);
  assert.match(edited.errors[0].msg, /floor line 3 restates AGENTS\.md#scope, which changed; review the line, then update the hash/);
  const unrelated = fakeRepo({ 'IMPERIUM.md': entry(sha), 'AGENTS.md': OWNER.replace('Other text.', 'Different text.') });
  checkFloorMarkers(unrelated, { active: true });
  assert.deepEqual(unrelated.errors, [], 'an edit outside the owner section does not change its hash');
  const missing = fakeRepo({ 'IMPERIUM.md': entry(sha) });
  checkFloorMarkers(missing, { active: true });
  assert.match(missing.errors[0].msg, /does not exist/);
});

test('purity: a core link through the pack-root placeholder is an error outside agent bodies; commands may keep it', () => {
  const link = 'See [g](${CLAUDE_PLUGIN_ROOT}/guides/g.md).\n';
  const guide = { 'guides/g.md': doc('core') };
  const bad = run({ ...guide, 'workflows/a.md': doc('core', link) });
  assert.equal(bad.code, 1);
  assert.match(bad.out, /workflows\/a\.md:4: core text has 1 "link:pack-root" \(baseline 0\)/);
  assert.equal(run({ ...guide, 'workflows/a.md': doc('core', 'See [g](../guides/g.md).\n') }).code, 0);
  assert.equal(run({ ...guide, 'workflows/a.md': doc('core', 'Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/x.mjs"`.\n') }).code, 0);
  const agent = '---\nname: a\ndescription: "Doctrine leaf: a test agent."\ntier: specialist\nmodel: sonnet\n---\n# T\n\nRole: leaf. Lane: core. Load when: testing.\n' + link;
  const kept = run({ ...guide, 'agents/a.md': agent });
  assert.equal(kept.code, 0, `agent bodies keep the placeholder:\n${kept.out}`);
});
