// DCT-XHOST/XH3: core prose names no host control except the allow-listed hits, and every plugin-root link can be
// rewritten by the pack builder. Mutation cases prove the scan notices a new token and a stale allow-list entry.
import '../../sandbox-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tokenHits, unrewritableRoots } from './neutral.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '../../..');
const allow = JSON.parse(readFileSync(join(HERE, 'allow-list.json'), 'utf8'));
const allowed = new Map(allow.tokens.map((a) => [`${a.file}\0${a.token}`, a.count]));

/** Differences between the scanned hits and the allow-list, as readable strings. */
function drift(hits) {
  const out = [];
  for (const [key, n] of hits) {
    const [file, token] = key.split('\0');
    if (!allowed.has(key)) out.push(`${file}: "${token}" x${n} is not allow-listed`);
    else if (allowed.get(key) !== n) out.push(`${file}: "${token}" x${n}, allow-list says ${allowed.get(key)}`);
  }
  for (const key of allowed.keys()) if (!hits.has(key)) out.push(`${key.replace('\0', ': "')}" is allow-listed but no longer present`);
  return out;
}

test('core prose holds only the allow-listed host tokens', () => {
  assert.deepEqual(drift(tokenHits(ROOT)), []);
});

test('every allow-list entry has a reason', () => {
  for (const a of [...allow.tokens, ...allow.rootTokenProse]) assert.ok(a.reason.length > 10);
});

test('plugin-root uses are rewritable links except the listed prose', () => {
  assert.deepEqual(unrewritableRoots(ROOT), allow.rootTokenProse.map((p) => p.location));
});

test('profiles name their agent without the dispatch parameter', () => {
  const profile = readFileSync(join(ROOT, 'profiles/AGENTS.implementer.md'), 'utf8');
  assert.ok(profile.includes('Root dispatches it as agent `doctrine:implementer`'));
  assert.ok(!profile.includes('subagent_type'));
});

/** Copy the scanned directories to a temp tree, apply `mutate(dir)`, and return the drift of that tree. */
function mutatedDrift(mutate) {
  const dir = mkdtempSync(join(tmpdir(), 'xhost-neutral-'));
  try {
    for (const d of ['guides', 'learning', 'profiles', 'skills', 'templates', 'workflows', 'hosts']) cpSync(join(ROOT, d), join(dir, d), { recursive: true });
    mutate(dir);
    return drift(tokenHits(dir));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('a new host token in a profile is reported', () => {
  const found = mutatedDrift((d) => {
    const f = join(d, 'profiles/AGENTS.critic.md');
    writeFileSync(f, `${readFileSync(f, 'utf8')}\nDispatch with subagent_type: "doctrine:critic".\n`);
  });
  assert.deepEqual(found, ['profiles/AGENTS.critic.md: "subagent_type" x1 is not allow-listed']);
});

test('a stale allow-list entry is reported', () => {
  const found = mutatedDrift((d) => {
    const f = join(d, 'skills/ci-and-hardware/SKILL.md');
    writeFileSync(f, readFileSync(f, 'utf8').replace('/hwlock', 'the manual lock control'));
  });
  assert.equal(found.length, 1);
  assert.ok(found[0].includes('no longer present'));
});
