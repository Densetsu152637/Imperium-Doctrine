import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = resolve(dirname(fileURLToPath(import.meta.url)), '../../scripts/check-docs.mjs');

function run(files, extra = []) {
  const root = mkdtempSync(join(tmpdir(), 'check-docs-'));
  try {
    for (const [name, body] of Object.entries(files)) {
      const p = join(root, name);
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, body);
    }
    const r = spawnSync(process.execPath, [script, '--root', root, ...extra], { encoding: 'utf8' });
    return { code: r.status, out: r.stdout + r.stderr };
  } finally { rmSync(root, { recursive: true, force: true }); }
}

const role = (extra = '') => `# T\n\nRole: shared. Load when: testing.${extra}\n`;
const skill = (fm, body = '# S\n') => `---\n${fm}\n---\n${body}`;

/** Exit 1 with every error line matching re, so the case passes only for the rule it tests. */
function failsOnly(r, re, label) {
  const errors = r.out.split('\n').filter((l) => /^\S.*:\d+: /.test(l) && !/:\d+: warning: /.test(l));
  assert.equal(r.code, 1, `${label ?? re}\n${r.out}`);
  assert.ok(errors.length > 0 && errors.every((l) => re.test(l)), `${label ?? re}: unexpected errors\n${r.out}`);
}

test('clean tree exits 0', () => {
  const r = run({ 'README.md': '# R\n\nSee [g](guides/a.md#sec).\n', 'guides/a.md': role('\n\n## Sec\n') });
  assert.equal(r.code, 0, r.out);
});

test('broken link exits 1 with file:line', () => {
  const r = run({ 'README.md': '# R\n\n[x](missing.md)\n' });
  assert.equal(r.code, 1);
  assert.match(r.out, /README\.md:3: link target not found/);
});

test('broken anchor exits 1; same-file anchor and <a id> work', () => {
  const bad = run({ 'README.md': '# R\n\n[x](#nope)\n' });
  assert.equal(bad.code, 1);
  assert.match(bad.out, /anchor not found/);
  const good = run({ 'README.md': '# R\n\n[a](#my-heading-1) [b](#custom) [c](#r)\n\n## My Heading\n\n## My Heading\n\n<a id="custom"></a>\n' });
  assert.equal(good.code, 0, good.out);
});

test('code blocks and inline code are skipped; external and absolute links ignored', () => {
  const r = run({ 'README.md': '# R\n\n```\n[x](nope.md)\n```\n`[y](nope2.md)` [h](https://example.com/x) [d](D:/a/b.md)\n' });
  assert.equal(r.code, 0, r.out);
});

test('missing local-paths link only warns', () => {
  const r = run({ 'README.md': '# R\n\n[x](local-paths/plan.md)\n' });
  assert.equal(r.code, 0);
  assert.match(r.out, /warning: optional link target/);
});

test('Role line is enforced under guides/, exempt for SKILL.md and others', () => {
  const bad = run({ 'guides/a.md': '# T\n\nNo role here.\n' });
  assert.equal(bad.code, 1);
  assert.match(bad.out, /guides\/a\.md:3/);
  const badRole = run({ 'workflows/a.md': '# T\n\nRole: boss. Load when: x.\n' });
  assert.equal(badRole.code, 1);
  const ok = run({ 'skills/a/SKILL.md': skill('name: a\ndescription: Use when a.'), 'docs/x.md': '# X\n' });
  assert.equal(ok.code, 0, ok.out);
});

test('byte budgets', () => {
  const big = (n) => `# T\n\n${'x'.repeat(n)}\n`;
  assert.equal(run({ 'AGENTS.md': big(10001) }).code, 1);
  assert.equal(run({ 'AGENTS.md': big(9000) }).code, 0);
  assert.equal(run({ 'docs/other.md': big(16001) }).code, 1);
  assert.equal(run({ 'docs/other.md': big(15000) }).code, 0);
});

test('SKILL.md line limit', () => {
  const body = '# S\n' + 'line\n'.repeat(500);
  const r = run({ 'skills/a/SKILL.md': skill('name: a\ndescription: Use when d.', body) });
  failsOnly(r, /lines \(max 500\)/);
});

test('SKILL.md frontmatter rules', () => {
  failsOnly(run({ 'skills/a/SKILL.md': '# no frontmatter\n' }), /missing YAML frontmatter/);
  failsOnly(run({ 'skills/a/SKILL.md': skill('name: b\ndescription: Use when d.') }), /does not equal folder "a"/, 'name must equal folder');
  failsOnly(run({ 'skills/My_Skill/SKILL.md': skill('name: My_Skill\ndescription: Use when d.') }), /is not kebab-case/, 'kebab-case');
  failsOnly(run({ 'skills/a/SKILL.md': skill('name: a\ndescription:') }), /description` missing or empty/, 'empty description');
  // Scoped: the repository rules would also report the 250-character limit for new descriptions.
  failsOnly(run({ 'skills/a/SKILL.md': skill(`name: a\ndescription: Use when ${'d'.repeat(1530)}`) }, ['--paths', 'skills']), /chars \(max 1536\)/, 'too long');
  // Scoped: the repository rules cap new descriptions at 250 characters.
  const warn = run({ 'skills/a/SKILL.md': skill(`name: a\ndescription: ${'d'.repeat(500)}`) }, ['--paths', 'skills']);
  assert.equal(warn.code, 0);
  assert.match(warn.out, /warning/);
  for (const k of ['context: fork', 'disable-model-invocation: true', 'allowed-tools: Bash']) {
    failsOnly(run({ 'skills/a/SKILL.md': skill(`name: a\ndescription: Use when d.\n${k}`) }), new RegExp(`key \`${k.split(':')[0]}\` is not allowed`), k);
  }
  failsOnly(run({ 'skills/a/SKILL.md': skill('name: a\ndescription: Use when x: y') }), /contains ': ' or ' #'; quote the value/, 'unquoted colon');
  assert.equal(run({ 'skills/a/SKILL.md': skill('name: a\ndescription: "Use when x: y"') }).code, 0, 'quoted colon');
  assert.equal(run({ 'skills/a/SKILL.md': skill('name: a\ndescription: Use when d.'), 'skills/a/extra.md': '# Extra\n' }).code, 0, 'supporting files need no Role line');
  const folded = run({ 'skills/a/SKILL.md': skill('name: a\ndescription: >\n  Use when folded\n  more') });
  assert.equal(folded.code, 0, folded.out);
});

test('plugin manifests', () => {
  // A plugin checkout also needs the repository rules' inputs (tested in guards.mjs); these fixtures carry them.
  const inputs = {
    'scripts/doc-map.json': '{"entries":[]}',
    'tests/rules-baseline.json': '{"rules":[]}',
    'tests/lanes-baseline.json': '{"entries":[]}',
    'scripts/hooks/session-start.mjs': 'export function handle() { return null; }\n',
    'evals/README.md': '# Evals\n\n## Skill coverage exemptions\n',
  };
  failsOnly(run({ ...inputs, '.claude-plugin/plugin.json': '{not json' }), /invalid JSON/);
  failsOnly(run({ ...inputs, '.claude-plugin/plugin.json': '{"version":"1"}' }), /manifest has no `name`/);
  const ok = run({ ...inputs, '.claude-plugin/marketplace.json': '{"name":"m"}', '.claude-plugin/plugin.json': '{"name":"p"}' });
  assert.equal(ok.code, 0, ok.out);
});

test('${CLAUDE_PLUGIN_ROOT} links resolve from the repo root', () => {
  const files = { 'guides/a.md': role() };
  // Core text may not use the placeholder (rule 14), so the linking skill is tagged as a host-lane file.
  const lane = 'Role: shared. Lane: claude. Load when: x.';
  files['skills/a/SKILL.md'] = skill('name: a\ndescription: Use when d.', `# S\n\n${lane}\n\n[g](\${CLAUDE_PLUGIN_ROOT}/guides/a.md)\n`);
  assert.equal(run(files).code, 0);
  files['skills/a/SKILL.md'] = skill('name: a\ndescription: Use when d.', `# S\n\n${lane}\n\n[g](\${CLAUDE_PLUGIN_ROOT}/guides/zz.md)\n`);
  failsOnly(run(files), /link target not found: \$\{CLAUDE_PLUGIN_ROOT\}\/guides\/zz\.md/);
});

test('tests/ fixtures are excluded from the scan; --paths scopes checks', () => {
  assert.equal(run({ 'tests/fx/bad.md': '[x](nope.md)\n' }).code, 0);
  const files = { 'a/bad.md': '# A\n\n[x](nope.md)\n', 'b/ok.md': '# B\n' };
  assert.equal(run(files).code, 1);
  assert.equal(run(files, ['--paths', 'b']).code, 0);
  assert.equal(run(files, ['--paths', 'a/*.md']).code, 1);
});

test('a changelog fragment link resolves from the repository root, where its text is assembled', () => {
  const ok = run({ 'changelog.d/a.md': '---\nsection: Added\n---\n- See [r](skills/operations/release.md#changelog-fragments).\n', 'skills/operations/release.md': role('\n\n## Changelog fragments\n') });
  assert.equal(ok.code, 0, ok.out);
  const bad = run({ 'changelog.d/a.md': '---\nsection: Added\n---\n- See [r](skills/missing.md).\n' });
  assert.equal(bad.code, 1);
  assert.match(bad.out, /changelog\.d\/a\.md:4: link target not found: skills\/missing\.md/);
});

// Built at run time, so this file holds no line that starts with a marker.
const [ours, base, split, theirs] = ['<', '|', '=', '>'].map((c) => c.repeat(7));

test('conflict markers fail in any text file, with file:line for each marker', () => {
  const r = run({ 'data/a.txt': `one\n${ours} HEAD\ntwo\n${base} base\n${split}\nthree\n${theirs} node/x\n` });
  failsOnly(r, /^data\/a\.txt:(2|4|5|7): merge conflict marker/);
  assert.equal(r.out.match(/merge conflict marker/g).length, 4, r.out);
  failsOnly(run({ 'README.md': `# R\r\n\r\n${theirs} node/x\r\n` }), /^README\.md:3: merge conflict marker/);
});

test('a heading underline, an indented marker and a binary file are not conflicts', () => {
  const r = run({ 'README.md': `Title\n${split}\n\n    ${ours} HEAD\n`, 'a.bin': `\0\n${ours} HEAD\n` });
  assert.equal(r.code, 0, r.out);
});

test('every run prints size, limit and headroom per budget, most crowded first, and names untracked files', () => {
  const full = `${role()}${'x'.repeat(12000)}\n`;
  const root = mkdtempSync(join(tmpdir(), 'check-docs-'));
  try {
    mkdirSync(join(root, 'guides'));
    writeFileSync(join(root, 'guides/small.md'), role());
    writeFileSync(join(root, 'guides/full.md'), full);
    spawnSync('git', ['init', '-q'], { cwd: root });
    spawnSync('git', ['add', 'guides'], { cwd: root });
    const clean = spawnSync(process.execPath, [script, '--root', root], { encoding: 'utf8' });
    assert.equal(clean.status, 0, clean.stdout);
    const lines = clean.stdout.split('\n').filter((l) => l.startsWith('budget: '));
    assert.equal(lines[0], `budget: guides/full.md: ${full.length} of 16000 bytes, ${16000 - full.length} left`);
    assert.match(lines[1], /^budget: guides\/small\.md: /);
    assert.doesNotMatch(clean.stdout, /not counted/);
    writeFileSync(join(root, 'guides/new.md'), role());
    const dirty = spawnSync(process.execPath, [script, '--root', root], { encoding: 'utf8' });
    assert.equal(dirty.status, 0, dirty.stdout);
    assert.match(dirty.stdout, /^check-docs: not counted \(untracked\): guides\/new\.md$/m);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
