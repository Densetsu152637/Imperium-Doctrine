import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { HANDOVER_MAX_CHARS, handoverNotes, loadHandoverSchema } from '../../scripts/hooks/lib/handover.mjs';
import { fencedJsonBlocks } from '../../scripts/hooks/lib/result-block.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const env = { CLAUDE_PLUGIN_ROOT: root };
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const schema = loadHandoverSchema(env);
const sha = 'a'.repeat(40);

// Invented examples, one part per profile.
const parts = {
  analyst: { data: [{ path: 'data/sales.csv', version: 'sha256 1a2b' }], calculations: [{ path: 'calc/mean.py', result: 'mean 4.2' }] },
  architect: { options: [{ name: 'queue', verdict: 'rejected: no ordering' }], leaning: 'log table' },
  auditor: { covered: ['login route'], uncovered: ['reset route'], candidates: [{ claim: 'no rate limit', proof: 'suspected', at: 'src/a.js:4' }] },
  critic: { covered: ['src/a.js'], uncovered: ['tests'], candidates: [] },
  debugger: { reproduction: 'run x twice', ruled_out: [{ hypothesis: 'cache', by: 'disabled, still fails' }], hypothesis: 'race in open()' },
  documenter: { updated: ['docs/a.md'], pending: [{ path: 'docs/b.md', why: 'flag not final' }] },
  explorer: { read: ['src/a.js:1-40'], claims: [{ claim: 'one caller', support: 'src/b.js:3' }], questions: [] },
  implementer: { acceptance: [{ check: 'N1: ok', state: 'open' }], half_done: [] },
  innovator: { ideas: [{ name: 'batching', tier: 'B', status: 'sketched' }], unexplored: ['streaming'] },
  inspector: { inspected: [{ artifact: 'a.mp4', range: '0-20 s', verdict: 'clean' }], remaining: ['a.mp4 20-60 s'] },
  'model-scout': { measured: [{ model: 'small-7b', result: '30 tok/s' }] },
  navigator: { app: 'npm start, localhost:3000', journeys: [{ journey: 'sign in', verdict: 'pass' }] },
  researcher: { sources: [{ ref: 'https://example.org/spec', supports: 'limit is 10' }], questions: ['is it per user?'] },
  tester: { tests: [{ name: 'rejects empty', state: 'failing as expected' }], uncovered: ['large input'] },
  validator: { checks: [{ check: 'N1', result: 'unrun', how: 'node --test' }] },
  orchestrator: { assigned: [{ task: 'T2', worker: 'agent-a', revision: 'a1b2c3d4', attempt: 1 }], reconciled: [{ task: 'T2', worker: 'agent-a', revision: 'a1b2c3d4', attempt: 1, outcome: 'complete', evidence: 'a1b2c3d4 src/a.js:1' }], unresolved: [] },
};

const make = (profile, over = {}) => ({
  schema: 'doctrine-handover/1', task: 'T1 sample', profile, stop: { reason: 'limit' },
  state: { uncommitted: [], branch: 'node/t1', sha }, done: [], open: [{ item: 'a', do: 'b' }], next: 'read src/a.js:1',
  unchecked: [], ...(profile === 'implementer' ? { map: ['src/a.js:1 - entry'] } : {}), part: parts[profile], ...over,
});
const notes = (handover, status = 'blocked') => handoverNotes({ status, handover }, env);

describe('hand-over schema', () => {
  const profiles = fs.readdirSync(path.join(root, 'agents')).map((f) => f.replace(/\.md$/, '')).sort();

  test('every agent profile has a part, an invented example and a one-line link', () => {
    assert.deepEqual(Object.keys(schema.$defs).sort(), profiles);
    assert.deepEqual([...schema.properties.profile.enum].sort(), profiles);
    assert.deepEqual(Object.keys(parts).sort(), profiles);
    // The implementer and critic bodies are at their size limits, so they carry the link alone.
    for (const p of profiles) assert.match(read(`agents/${p}.md`), p === 'implementer' || p === 'critic' ? /templates\/handover\.md\)/ : new RegExp(`templates/handover\\.md#parts\\), part \`${p}\``), p);
  });

  for (const [profile, part] of Object.entries(parts)) {
    test(`${profile}: the example passes and each required part field is named when missing`, () => {
      assert.deepEqual(notes(make(profile)), []);
      for (const field of schema.$defs[profile].required) {
        const rest = { ...part };
        delete rest[field];
        assert.deepEqual(notes(make(profile, { part: rest })), [`handover.part: missing required property "${field}"`]);
      }
    });
  }

  test('the template lists every field of every part and its example passes', () => {
    const page = read('templates/handover.md');
    for (const [profile, def] of Object.entries(schema.$defs)) {
      const line = page.split(/\r?\n/).find((l) => l.startsWith('- `') && l.includes(`\`${profile}\``));
      assert.ok(line, profile);
      for (const field of Object.keys(def.properties)) assert.ok(line.includes(`\`${field}\``), `${profile}.${field}`);
    }
    for (const field of schema.required) assert.ok(page.includes(`\`${field}\``), field);
    assert.deepEqual(notes(JSON.parse(fencedJsonBlocks(page)[0].text)), []);
  });

  test('core gaps, a blocked stop without a condition, over-long text and size are noted', () => {
    const gap = make('critic');
    delete gap.next;
    assert.deepEqual(notes(gap), ['handover: missing required property "next"']);
    assert.match(notes(make('critic', { stop: { reason: 'blocked' } })).join(), /resume_when/);
    assert.match(notes(make('critic', { next: 'x'.repeat(301) })).join(), /handover\.next/);
    assert.match(notes(make('implementer', { state: { uncommitted: [] } })).join(), /"sha"/);
    const big = make('critic', { done: Array.from({ length: 40 }, () => ({ item: 'i'.repeat(80), ref: 'r'.repeat(160) })) });
    assert.ok(JSON.stringify(big).length > HANDOVER_MAX_CHARS);
    assert.match(notes(big).join(), /keep it under/);
  });

  test('the template separates the limit stop from a block', () => {
    assert.match(read('templates/handover.md'), /A tool-call limit is reason `limit`, even though the result status is `blocked`/);
  });

  test('only a blocked result needs one, and odd values never throw', () => {
    assert.deepEqual(handoverNotes({ status: 'ready for review' }, env), []);
    assert.equal(handoverNotes({ status: 'blocked' }, env).length, 1);
    for (const odd of [null, 'left: all', 3, [], {}]) assert.ok(notes(odd).length > 0);
  });
});
