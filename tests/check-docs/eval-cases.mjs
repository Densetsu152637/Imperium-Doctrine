// Structure of the eval cases under evals/: the `claude plugin eval` runner needs a login and costs money, so CI
// cannot run the cases; this parses every one and holds the shape the coverage policy relies on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const evals = join(root, 'evals');

/** Flat `key: value` frontmatter of a case file, or null without it. */
function front(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return null;
  const out = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z_]+):\s*(.*)$/.exec(line);
    if (kv) out[kv[1]] = kv[2].replace(/^["']|["']$/g, '');
  }
  return out;
}

const cases = readdirSync(evals, { withFileTypes: true })
  .filter((d) => d.isDirectory() && d.name !== 'results' && existsSync(join(evals, d.name, 'prompt.md')))
  .map((d) => d.name);

test('every eval case has a prompt with frontmatter and at least one grader', () => {
  assert.ok(cases.length > 0);
  for (const name of cases) {
    const prompt = front(readFileSync(join(evals, name, 'prompt.md'), 'utf8'));
    assert.ok(prompt?.max_turns && prompt.timeout_seconds && prompt.tags, `${name}: prompt frontmatter`);
    const gdir = join(evals, name, 'graders');
    const graders = existsSync(gdir) ? readdirSync(gdir).filter((f) => f.endsWith('.md')) : [];
    assert.ok(graders.length > 0, `${name}: no graders`);
    for (const g of graders) {
      assert.ok(front(readFileSync(join(gdir, g), 'utf8'))?.type, `${name}/${g}: grader type`);
    }
  }
});

test('an Imperium case can read the dispatch file that holds its rule', () => {
  // skills/dispatch/SKILL.md only links to imperium.md, so a case without Read never sees the rule it tests.
  for (const name of cases.filter((n) => n.startsWith('imperium-'))) {
    const prompt = front(readFileSync(join(evals, name, 'prompt.md'), 'utf8'));
    assert.match(prompt.allowed_tools ?? '', /\bRead\b/, `${name}: allowed_tools lacks Read`);
  }
});

test('a skill trigger case fires its own skill; a no- case stays silent on it in both arms', () => {
  for (const name of cases.filter((n) => n.endsWith('-skill'))) {
    const negative = name.startsWith('no-');
    const skill = name.replace(/^no-/, '').replace(/-skill$/, '');
    assert.ok(existsSync(join(root, 'skills', skill, 'SKILL.md')), `${name}: no skill "${skill}"`);
    const gdir = join(evals, name, 'graders');
    for (const g of readdirSync(gdir)) {
      const f = front(readFileSync(join(gdir, g), 'utf8'));
      assert.equal(f.type, 'tool_used', `${name}/${g}`);
      assert.equal(f.tool, 'Skill', `${name}/${g}`);
      assert.equal(f.input_match, skill, `${name}/${g}: input_match`);
      if (negative) assert.deepEqual([f.min, f.max, f.arm], ['0', '0', 'both'], `${name}/${g}: silence bounds`);
    }
  }
});

test('the eval README lists every skill case by name, so a reader finds each one', () => {
  const readme = readFileSync(join(evals, 'README.md'), 'utf8');
  for (const name of cases.filter((n) => n.endsWith('-skill') && !n.startsWith('no-'))) {
    assert.ok(readme.includes(`\`${name}\``), `${name} missing from evals/README.md`);
  }
});

test('the eval README states the current case count, so the cost line cannot drift', () => {
  // The count of case directories (results/ excluded); a stale count was R3-7 (thirty-five against 39).
  const readme = readFileSync(join(evals, 'README.md'), 'utf8');
  assert.ok(readme.includes(`The ${cases.length} cases are 3 to 6 turns each`), `evals/README.md cost line does not state ${cases.length} cases`);
});
