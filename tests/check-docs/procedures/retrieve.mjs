import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { main as lookup } from '../../../scripts/context.mjs';
import { resolveScope } from '../../../scripts/context/policy.mjs';
import { openStore } from '../../../scripts/context/store.mjs';
import { handleContextRestore } from '../../../scripts/hooks/context-restore.mjs';
import { listSkills } from '../../../scripts/hooks/lib/skills-index.mjs';
import { run as verify } from '../../../scripts/hosts/host-build.mjs';
import { run as preview } from '../../../scripts/hosts/host-install.mjs';
import { MANIFEST_NAME } from '../../../scripts/hosts/lib/install.mjs';
import { knownPaths, LOCK_NAME, renderPackage, resolveLink, rewriteLinks, sha256 } from '../../../scripts/hosts/lib/pack.mjs';
import { loadRegistry } from '../../../scripts/hosts/lib/registry.mjs';
import { makeContextTmp } from '../../hooks/context-fixture.mjs';
import { rmTmp } from '../../hooks/helpers.mjs';

const readDoc = (file) => readFileSync(new URL('../../../' + file, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const guidePath = 'guides/context-output.md';
const guide = readDoc(guidePath);
const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const STANDALONE_TRIGGER = 'Skill discovery or package provenance comparison';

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
  assert.match(refine, /Stop when the lines establish the cause or a fresh read is needed/);
});

function leafTable(doc) {
  const index = section(doc, '## Leaf index');
  const table = /^\| Trigger \| Load \|\n(?:\|[^\n]*\|\n?)+/m.exec(index)?.[0];
  assert.ok(table, 'Leaf index trigger table');
  return table;
}

function standaloneRow(doc) {
  return leafTable(doc).split('\n').find((line) => line.startsWith('| ' + STANDALONE_TRIGGER + ' |'));
}

const proposedRow = '| ' + STANDALONE_TRIGGER + ' | [context output](../guides/context-output.md) |';

function overlayLeaf(doc) {
  if (standaloneRow(doc)) return doc;
  const table = leafTable(doc);
  return doc.replace(table, table.trimEnd() + '\n' + proposedRow + '\n');
}

test('a row outside the leaf index table cannot satisfy proposed ingress', () => {
  const raw = readDoc('workflows/AGENTS.leaf.md');
  const table = leafTable(raw);
  const withoutRoute = raw.replace(table, table.replace((standaloneRow(raw) ?? proposedRow) + '\n', ''));
  const stray = withoutRoute.replace(leafTable(withoutRoute), leafTable(withoutRoute).trimEnd() + '\n\n' + proposedRow + '\n');
  assert.equal(standaloneRow(stray), undefined);
});

test('registered host entries reach the proposed leaf row directly and through root Shared owners', () => {
  const rootFile = 'workflows/AGENTS.root.md';
  const leafFile = 'workflows/AGENTS.leaf.md';

  for (const host of loadRegistry(repoRoot).hosts) {
    const { contents } = renderPackage(host, { root: repoRoot });
    const packed = (file) => contents.get(file)?.toString().replace(/\r\n/g, '\n');
    const entryFile = host.entry.file;
    assert.ok(packed(entryFile), host.id);
    if (entryFile !== 'AGENTS.md') {
      const imported = /^@(AGENTS\.md)$/m.exec(packed(entryFile))?.[1];
      assert.equal(resolveLink(entryFile, imported)?.path, 'AGENTS.md', host.id);
    }
    const sharedEntry = packed('AGENTS.md');
    assert.ok(sharedEntry?.includes('](' + rootFile + ')'), host.id);
    assert.ok(sharedEntry?.includes('](' + leafFile + ')'), host.id);

    const ownerIndex = section(packed(rootFile), '## Owner index');
    assert.doesNotMatch(ownerIndex, /\| Skill discovery or package provenance comparison \|/);
    const inheritedTarget = /^Shared owners:.*\]\(([^)]+)\)/m.exec(ownerIndex)?.[1];
    assert.deepEqual(resolveLink(rootFile, inheritedTarget), { path: leafFile, suffix: '#leaf-index', fromRoot: false }, host.id);

    const overlaid = overlayLeaf(packed(leafFile));
    const rewrites = rewriteLinks(overlaid, leafFile, knownPaths([...contents.keys()]));
    const loadCell = standaloneRow(rewrites.text).split('|')[2];
    const target = /\]\(([^)]+)\)/.exec(loadCell)?.[1];
    assert.equal(resolveLink(leafFile, target)?.path, guidePath, host.id);
    const packedGuide = packed(guidePath);
    assert.ok(packedGuide, host.id);
    assert.ok(section(packedGuide, '## Compare context discovery metadata'));
    assert.ok(section(packedGuide, '## Preview a proposed package selection'));
  }
});

test('a discovery request without an authorized inventory leaves metadata inspection pending', () => {
  const entry = section(guide, '## Compare context discovery metadata');
  assert.match(entry, /use only supplied or authorized metadata\. Without that scope, leave discovery pending/);
  assert.match(entry, /keep instruction bodies out/);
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

  assert.match(section(guide, '## Compare context discovery metadata'), /Report unknown version, trigger, eligibility or size/);
});

test('versioned skill walkthrough keeps selection, exclusions and changed evidence distinct', () => {
  const cases = section(guide, '### Example skill comparison');
  assert.match(cases, /editor-tools@41.*draft-review.*compare drafts.*eligible.*draft-publish.*manual-only.*publication authority/);
  assert.match(cases, /Both entries at 41 \| Suggest `draft-review@41` for “compare drafts,” awaiting selection\. Withhold publishing/);
  assert.match(cases, /Publishing entry alone \| No eligible match/);
  assert.match(cases, /Review needs 900 bytes and the load budget is 600 bytes \| Withhold\. Above budget/);
  assert.match(cases, /budget is 600 bytes but review size is missing \| Withhold\. Size unknown/);
  assert.match(cases, /Another origin claims the same review ID and revision \| Keep the records distinct\. Ask which origin applies/);
  const admission = section(guide, '## Compare context discovery metadata');
  assert.match(admission, /deduplicate by origin, ID and revision/);
  assert.match(admission, /size exceeds a stated load budget or the size cannot be checked against that budget/);
  assert.match(cases, /Two eligible entries with the same trigger \| Ambiguous/);
  assert.match(cases, /User declines `draft-review` \| Declined\. Load nothing/);
  assert.match(cases, /Inventory moves to 42.*41 suggestion is stale\. Eligibility and trigger at 42 are unknown\. Withhold the suggestion/);
});

function writeLock(directory, files) {
  const lockPath = join(directory, LOCK_NAME);
  const body = JSON.stringify({ schema: 'doctrine-pack/1', host: 'generic', status: 'unverified', files });
  writeFileSync(lockPath, body);
  return sha256(body);
}

test('package dry-run is read-only and content drift or an unapproved collision is refused', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'doctrine-retrieve-pack-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const packageDir = join(directory, 'candidate');
  const target = join(directory, 'target');
  mkdirSync(packageDir);
  mkdirSync(target);
  const packageFile = join(packageDir, 'guide.md');
  const approvedBody = 'Fixture guide';
  writeFileSync(packageFile, approvedBody);
  const approvedDigest = writeLock(packageDir, { 'guide.md': sha256(approvedBody) });

  const dryRun = () => preview(['--pack', packageDir, '--target', target, '--host', 'generic', '--dry-run']);
  assert.match(verify(['--verify', packageDir]).out, /matches its generated\.lock/);
  const bare = verify(['--verify', target]);
  assert.equal(bare.code, 1);
  assert.match(bare.out, /generated\.lock: missing/);
  const planned = dryRun();
  assert.equal(planned.code, 0);
  assert.match(planned.out, /dry run: generic: 1 written, 0 unchanged, 0 backed up/);
  assert.deepEqual(readdirSync(target), []);

  writeFileSync(join(target, 'guide.md'), 'local copy');
  const prior = JSON.stringify({
    schema: 'doctrine-install/1', host: 'generic', files: { 'guide.md': sha256('local copy') },
  });
  writeFileSync(join(target, MANIFEST_NAME), prior);
  const previouslyInstalled = verify(['--verify', target]);
  assert.equal(previouslyInstalled.code, 0);
  assert.match(previouslyInstalled.out, /matches its \.doctrine-install\.json/);
  const collision = dryRun();
  assert.equal(collision.code, 1);
  assert.match(collision.out, /refusing to overwrite.*guide\.md/);
  writeFileSync(packageFile, 'Changed after review');
  assert.equal(verify(['--verify', packageDir]).code, 1);
  const stale = dryRun();
  assert.equal(stale.code, 1);
  assert.match(stale.out, /hash differs from the lock/);
  assert.deepEqual(readdirSync(target), [MANIFEST_NAME, 'guide.md']);
  assert.equal(readFileSync(join(target, MANIFEST_NAME), 'utf8'), prior);
  assert.equal(readFileSync(join(target, 'guide.md'), 'utf8'), 'local copy');

  const changedDigest = writeLock(packageDir, { 'guide.md': sha256('Changed after review') });
  const blockedTarget = join(directory, 'blocked');
  mkdirSync(join(blockedTarget, MANIFEST_NAME), { recursive: true });
  const blocked = preview(['--pack', packageDir, '--target', blockedTarget, '--host', 'generic', '--dry-run']);
  assert.equal(blocked.code, 1);
  assert.match(blocked.out, /\.doctrine-install\.json: the destination exists and is not a regular file/);
  assert.deepEqual(readdirSync(blockedTarget), [MANIFEST_NAME]);
  assert.notEqual(changedDigest, approvedDigest);
  const verifiedAgain = verify(['--verify', packageDir]);
  assert.equal(verifiedAgain.code, 0);
  assert.match(verifiedAgain.out, /matches its generated\.lock/);

  const compare = section(guide, '## Preview a proposed package selection');
  assert.match(compare, /previous snapshot locator only if supplied and verified/);
  assert.match(compare, /Follow declared dependencies transitively.*record the closure or blocking omission/);
  assert.match(compare, /authorized bare target can proceed to dry-run with no prior install evidence/);
  assert.match(compare, /when a prior install is claimed or a manifest exists/);
  assert.match(compare, /installer dry-run.*outcome and collision details in the receipt/);
  assert.match(compare, /If either digest or the target changes, treat the receipt as stale and verify again/);
});

test('an installed manifest can pass, fail or remain unverified when both artifacts are present', (t) => {
  const target = mkdtempSync(join(tmpdir(), 'doctrine-retrieve-install-manifest-'));
  t.after(() => rmSync(target, { recursive: true, force: true }));
  const file = join(target, 'guide.md');
  const manifest = join(target, MANIFEST_NAME);
  const installedText = 'Previous guide';
  const manifestText = JSON.stringify({
    schema: 'doctrine-install/1', host: 'generic', files: { 'guide.md': sha256(installedText) },
  });
  writeFileSync(file, installedText);
  writeFileSync(manifest, manifestText);

  const check = () => verify(['--verify', target]);
  const verified = check();
  assert.equal(verified.code, 0);
  assert.match(verified.out, /matches its \.doctrine-install\.json/);

  const drift = 'Edited after install';
  writeFileSync(file, drift);
  const stale = check();
  assert.equal(stale.code, 1);
  assert.match(stale.out, /guide\.md: hash differs from the manifest/);

  writeLock(target, { 'guide.md': sha256(drift), [MANIFEST_NAME]: sha256(manifestText) });
  const both = check();
  assert.equal(both.code, 0);
  assert.match(both.out, /matches its generated\.lock/);
  assert.doesNotMatch(both.out, /matches its \.doctrine-install\.json/);
  const compare = section(guide, '## Preview a proposed package selection');
  assert.match(compare, /A lock success leaves prior manifest verification unknown and the receipt incomplete/);
  assert.equal(readFileSync(manifest, 'utf8'), manifestText);
  assert.equal(readFileSync(file, 'utf8'), drift);
});
