import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { main as lookup } from '../../../scripts/context.mjs';
import { resolveScope } from '../../../scripts/context/policy.mjs';
import { openStore } from '../../../scripts/context/store.mjs';
import { handleContextRestore } from '../../../scripts/hooks/context-restore.mjs';
import { listSkills } from '../../../scripts/hooks/lib/skills-index.mjs';
import { run as verify } from '../../../scripts/hosts/host-build.mjs';
import { run as preview } from '../../../scripts/hosts/host-install.mjs';
import { LOCK_NAME, sha256 } from '../../../scripts/hosts/lib/pack.mjs';
import { makeContextTmp } from '../../hooks/context-fixture.mjs';
import { rmTmp } from '../../hooks/helpers.mjs';

const readDoc = (file) => readFileSync(new URL('../../../' + file, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const guide = readDoc('guides/context-output.md');

function section(text, heading) {
  const headings = text.split(/\n(?=#{1,3} )/);
  const match = headings.find((part) => part.split('\n', 1)[0] === heading);
  assert.ok(match, heading);
  return match;
}

test('root recovery and a leaf with the relevant host adapter reach the bounded evidence procedure', () => {
  assert.match(readDoc('workflows/AGENTS.root.md'), /Retained tool evidence|doctrine:recovery/);
  assert.match(section(readDoc('skills/recovery/SKILL.md'), '## Retained tool evidence'), /guides\/context-output\.md/);

  assert.match(readDoc('workflows/AGENTS.leaf.md'), /Host tool names.*host entry.*router.*controls named in the brief/);
  assert.match(section(readDoc('hosts/codex.md'), '### Large tool output'), /guides\/context-output\.md/);

  const refine = section(guide, '### Refine a narrow lookup');
  assert.match(refine, /full part and its line bounds before citing a claim/);
  assert.match(refine, /Stop when the inspected lines establish the cause or when the remaining uncertainty needs a fresh bounded read/);
});

test('ranked lookup reads bounded evidence and distinguishes a near match from an unavailable part', (t) => {
  const { input, env, id, key } = retainedEvidence(t);
  const search = (term) => lookup(['search', '--scope', key, '--host', 'codex', '--query', term, '--limit', '1'], env);
  const result = search('cache-v2');
  assert.equal(result.code, 0);
  assert.equal(result.out.status, 'partial');
  assert.equal(result.out.requestedHits, 1);
  assert.equal(result.out.returnedHits, 1);

  const match = result.out.matches[0];
  const args = ['read', '--scope', key, '--host', 'codex', '--id', match.id, '--part'];
  assert.equal(match.id, id);
  const read = lookup([...args, String(match.part)], env);
  assert.equal(read.code, 0);
  assert.equal(read.out.chunk.start, 44);
  assert.match(read.out.chunk.text, /ENOENT: cache-v2/);
  assert.equal(search('cache-v3').out.status, 'no_matches');
  assert.equal(lookup([...args, '7'], env).out.status, 'unavailable');

  const continuation = handleContextRestore(input, env);
  assert.match(continuation.hookSpecificOutput.additionalContext, new RegExp(id));
  assert.doesNotMatch(continuation.hookSpecificOutput.additionalContext, /ENOENT/);
  assert.equal(handleContextRestore({ ...input, agent_id: 'other-leaf' }, env), null);
  assert.equal(handleContextRestore({ ...input, source: 'startup' }, env), null);
});

function retainedEvidence(t) {
  const directory = makeContextTmp('doctrine-retrieve-');
  t.after(() => rmTmp(directory));
  const cwd = join(directory, 'workspace');
  mkdirSync(cwd);
  const input = { session_id: 'retrieve-fixture', cwd, hook_event_name: 'SessionStart', source: 'compact' };
  const env = { DOCTRINE_DATA_DIR: join(directory, 'state') };
  const scope = resolveScope(input, env, 'codex');
  assert.ok(scope);
  const id = 'a'.repeat(64);
  const text = 'ENOENT: settings.toml\nENOENT: cache-v2';
  const store = openStore(scope);
  try {
    assert.ok(store.put({
      id, tool: 'Read', time: Date.now(), bytes: Buffer.byteLength(text),
      chunks: [
        { part: 0, start: 43, end: 43, text: 'ENOENT: settings.toml\n' },
        { part: 1, start: 44, end: 44, text: 'ENOENT: cache-v2' },
      ],
    }));
  } finally {
    store.close();
  }
  return { input, env, id, key: scope.key };
}

test('readiness reports scoped metadata without claiming enablement or returning source text', (t) => {
  const { env, key } = retainedEvidence(t);
  const report = lookup(['stats', '--scope', key, '--host', 'codex'], env);
  assert.equal(report.code, 0);
  assert.deepEqual(report.out.retained, { sources: 1, parts: 2, bytes: 38 });
  assert.doesNotMatch(JSON.stringify(report.out), /ENOENT|cache-v2/);
  const otherHost = lookup(['stats', '--scope', key, '--host', 'claude'], env);
  assert.equal(otherHost.out.status, 'unavailable');
  assert.match(section(guide, '### Check whether retained evidence is available'), /cannot by itself show that a hook is disabled/);
});

test('skill metadata view supplies a description but no body or proof of authorization', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'doctrine-retrieve-skills-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const skill = join(directory, 'skills', 'draft-review');
  mkdirSync(skill, { recursive: true });
  writeFileSync(join(skill, 'SKILL.md'), '---\nname: draft-review\ndescription: Review two drafts\n---\nPrivate instruction body.\n');
  assert.deepEqual(listSkills({ CLAUDE_PLUGIN_ROOT: directory }), [{ name: 'draft-review', description: 'Review two drafts' }]);

  const compare = section(guide, '## Compare context discovery metadata');
  assert.match(compare, /trigger or eligibility, leave it out of suggestions/);
  assert.match(compare, /Exclude entries marked manual-only, entries that would require separate authority/);
  assert.match(compare, /\*\*no eligible match\*\*, \*\*ambiguous\*\*, \*\*declined\*\*, and \*\*awaiting selection\*\*/);
  assert.match(compare, /catalog revision changes, invalidate the previous comparison/);
  assert.match(compare, /existing role and owner trigger after selection/);
});

test('package dry-run is read-only and a stale lock or unapproved collision is refused', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'doctrine-retrieve-pack-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const packageDir = join(directory, 'candidate');
  const target = join(directory, 'target');
  mkdirSync(packageDir);
  mkdirSync(target);
  const packageFile = join(packageDir, 'guide.md');
  const approvedBody = 'Fixture guide';
  writeFileSync(packageFile, approvedBody);
  writeFileSync(join(packageDir, LOCK_NAME), JSON.stringify({
    schema: 'doctrine-pack/1', host: 'generic', status: 'unverified', files: { 'guide.md': sha256(approvedBody) },
  }));

  const dryRun = () => preview(['--pack', packageDir, '--target', target, '--host', 'generic', '--dry-run']);
  assert.equal(verify(['--verify', packageDir]).code, 0);
  const planned = dryRun();
  assert.equal(planned.code, 0);
  assert.match(planned.out, /dry run: generic: 1 written, 0 unchanged, 0 backed up/);
  assert.deepEqual(readdirSync(target), []);

  writeFileSync(join(target, 'guide.md'), 'local copy');
  const collision = dryRun();
  assert.equal(collision.code, 1);
  assert.match(collision.out, /refusing to overwrite.*guide\.md/);
  writeFileSync(packageFile, 'Changed after review');
  assert.equal(verify(['--verify', packageDir]).code, 1);
  const stale = dryRun();
  assert.equal(stale.code, 1);
  assert.match(stale.out, /hash differs from the lock/);
  assert.deepEqual(readdirSync(target), ['guide.md']);
  assert.equal(readFileSync(join(target, 'guide.md'), 'utf8'), 'local copy');

  const compare = section(guide, '## Preview a proposed package selection');
  assert.match(compare, /previous snapshot locator only if supplied and verified/);
  assert.match(compare, /If the target or either digest changes, mark the receipt stale/);
});
