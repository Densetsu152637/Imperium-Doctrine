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
  const r = run({ 'skills/a/SKILL.md': skill('name: a\ndescription: d', body) });
  assert.equal(r.code, 1);
  assert.match(r.out, /lines \(max 500\)/);
});

test('SKILL.md frontmatter rules', () => {
  assert.equal(run({ 'skills/a/SKILL.md': '# no frontmatter\n' }).code, 1);
  assert.equal(run({ 'skills/a/SKILL.md': skill('name: b\ndescription: d') }).code, 1, 'name must equal folder');
  assert.equal(run({ 'skills/My_Skill/SKILL.md': skill('name: My_Skill\ndescription: d') }).code, 1, 'kebab-case');
  assert.equal(run({ 'skills/a/SKILL.md': skill('name: a\ndescription:') }).code, 1, 'empty description');
  assert.equal(run({ 'skills/a/SKILL.md': skill(`name: a\ndescription: ${'d'.repeat(1537)}`) }).code, 1, 'too long');
  // Scoped: the repository rules cap new descriptions at 250 characters.
  const warn = run({ 'skills/a/SKILL.md': skill(`name: a\ndescription: ${'d'.repeat(500)}`) }, ['--paths', 'skills']);
  assert.equal(warn.code, 0);
  assert.match(warn.out, /warning/);
  for (const k of ['context: fork', 'disable-model-invocation: true', 'allowed-tools: Bash']) {
    assert.equal(run({ 'skills/a/SKILL.md': skill(`name: a\ndescription: d\n${k}`) }).code, 1, k);
  }
  assert.equal(run({ 'skills/a/SKILL.md': skill('name: a\ndescription: Use when x: y') }).code, 1, 'unquoted colon');
  assert.equal(run({ 'skills/a/SKILL.md': skill('name: a\ndescription: "Use when x: y"') }).code, 0, 'quoted colon');
  assert.equal(run({ 'skills/a/SKILL.md': skill('name: a\ndescription: Use when d.'), 'skills/a/extra.md': '# Extra\n' }).code, 0, 'supporting files need no Role line');
  const folded = run({ 'skills/a/SKILL.md': skill('name: a\ndescription: >\n  Use when folded\n  more') });
  assert.equal(folded.code, 0, folded.out);
});

test('plugin manifests', () => {
  assert.equal(run({ '.claude-plugin/plugin.json': '{not json' }).code, 1);
  assert.equal(run({ '.claude-plugin/plugin.json': '{"version":"1"}' }).code, 1);
  assert.equal(run({ '.claude-plugin/marketplace.json': '{"name":"m"}', '.claude-plugin/plugin.json': '{"name":"p"}' }).code, 0);
});

test('${CLAUDE_PLUGIN_ROOT} links resolve from the repo root', () => {
  const files = { 'guides/a.md': role(), 'skills/a/SKILL.md': skill('name: a\ndescription: Use when d.','# S\n\n[g](${CLAUDE_PLUGIN_ROOT}/guides/a.md)\n') };
  assert.equal(run(files).code, 0);
  files['skills/a/SKILL.md'] = skill('name: a\ndescription: d', '# S\n\n[g](${CLAUDE_PLUGIN_ROOT}/guides/zz.md)\n');
  assert.equal(run(files).code, 1);
});

test('tests/ fixtures are excluded from the scan; --paths scopes checks', () => {
  assert.equal(run({ 'tests/fx/bad.md': '[x](nope.md)\n' }).code, 0);
  const files = { 'a/bad.md': '# A\n\n[x](nope.md)\n', 'b/ok.md': '# B\n' };
  assert.equal(run(files).code, 1);
  assert.equal(run(files, ['--paths', 'b']).code, 0);
  assert.equal(run(files, ['--paths', 'a/*.md']).code, 1);
});
