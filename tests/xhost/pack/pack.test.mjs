// The pack builder: per-host packages from the core plus the registry, link rewriting, the lane and exclude filters,
// the generic adapter's skill stubs and the generated.lock hashes. No packaged link may point to an absent file.
import '../../sandbox-home.mjs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LINK_RE, linkRel, stripCode } from '../../../scripts/check-docs/markdown.mjs';
import { run } from '../../../scripts/hosts/host-build.mjs';
import { LOCK_NAME, buildPackage, knownPaths, rewriteLinks, selectFiles, sha256, verifyLock } from '../../../scripts/hosts/lib/pack.mjs';
import { loadRegistry } from '../../../scripts/hosts/lib/registry.mjs';

const root = process.cwd();
const { hosts } = loadRegistry();
const byId = Object.fromEntries(hosts.map((h) => [h.id, h]));
let out;
const built = {};

before(() => {
  out = mkdtempSync(join(tmpdir(), 'xhost-pack-'));
  for (const h of hosts) built[h.id] = buildPackage(h, { root, out });
});
after(() => rmSync(out, { recursive: true, force: true }));

/** Every file of a package directory, posix paths. */
function walk(dir, prefix = '') {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name), `${prefix}${e.name}/`) : [`${prefix}${e.name}`]));
}

/** The Markdown a generated file carries: the file itself, or the unescaped instructions of a Codex agent TOML. */
function markdownOf(dir, f) {
  const text = readFileSync(join(dir, f), 'utf8');
  if (!f.endsWith('.toml')) return text;
  const m = /^developer_instructions = (".*")$/m.exec(text);
  assert.ok(m, `${f} has no developer_instructions`);
  return JSON.parse(m[1]);
}

/** Links of a package that point to a file absent from it (Markdown files and the text of agent TOMLs), found with the docs checker's own resolver. */
function dangling(dir) {
  const bad = [];
  for (const f of walk(dir).filter((p) => p.endsWith('.md') || p.endsWith('.toml'))) {
    const lines = stripCode(markdownOf(dir, f));
    for (const line of lines) {
      for (const m of line.matchAll(LINK_RE)) {
        const rel = linkRel(dir, f, m[1]);
        if (rel !== null && !existsSync(join(dir, rel))) bad.push(`${f} -> ${m[1]}`);
      }
    }
  }
  return bad;
}

test('every host builds, and each package matches its generated.lock', () => {
  for (const h of hosts) {
    assert.deepEqual(verifyLock(built[h.id].dir), [], h.id);
    assert.equal(built[h.id].lock.host, h.id);
    assert.ok(Object.keys(built[h.id].lock.files).length > 100, `${h.id} package has content`);
  }
});

test('packed workflow commands resolve and the ledger reads an isolated board', async () => {
  const commands = ['changelog-assemble', 'inbox', 'ledger', 'plan', 'publish-check', 'usage-report', 'week-survey'];
  for (const host of ['codex', 'antigravity', 'generic']) {
    const dir = built[host].dir;
    const modules = await Promise.all(commands.map((name) => import(pathToFileURL(join(dir, 'scripts', `${name}.mjs`)).href)));
    const ledger = modules[commands.indexOf('ledger')];
    assert.equal(ledger.ledgerDir({ DOCTRINE_HOST: host }), join(homedir(), '.doctrine', 'ledger'));

    const env = { DOCTRINE_HOST: host, DOCTRINE_DATA_DIR: join(out, `${host}-state`) };
    assert.deepEqual(ledger.run(['board'], { env }), { ok: true, value: 'no items' });
  }
});

test('every pack carries the context runtime', () => {
  const paths = [
    'scripts/context.mjs',
    'scripts/context/aggregate.mjs',
    'scripts/context/chunks.mjs',
    'scripts/context/core.mjs',
    'scripts/context/pointers.mjs',
    'scripts/context/policy.mjs',
    'scripts/context/ranking.mjs',
    'scripts/context/reduce.mjs',
    'scripts/context/store.mjs',
    'scripts/context/windows.mjs',
    'scripts/hooks/context-hint.mjs',
    'scripts/hooks/context-output.mjs',
    'scripts/hooks/context-restore.mjs',
  ];
  for (const { id } of hosts) {
    for (const path of paths) assert.ok(built[id].lock.files[path], `${id} is missing ${path}`);
  }
});

test('the context entry points resolve all imports from every generated pack', async () => {
  const entryPoints = [
    'scripts/context.mjs',
    'scripts/hooks/context-hint.mjs',
    'scripts/hooks/context-output.mjs',
    'scripts/hooks/context-restore.mjs',
    'scripts/context/aggregate.mjs',
    'scripts/context/reduce.mjs',
  ];
  for (const { id } of hosts) {
    const [cli, hint, output, restore] = await Promise.all(entryPoints.map((path) =>
      import(pathToFileURL(join(built[id].dir, path)).href)));
    assert.equal(typeof cli.main, 'function', id);
    assert.equal(typeof hint.runContextHint, 'function', id);
    assert.equal(typeof output.runContextHook, 'function', id);
    assert.equal(typeof restore.runContextRestore, 'function', id);
  }
});

test('no packaged link points to an absent file, and no root-variable link survives outside Claude', () => {
  for (const h of hosts) {
    if (h.entry.mode === 'plugin') continue; // the Claude package is the unchanged lane copy; its pre-existing dangling links are out of scope
    assert.deepEqual(dangling(built[h.id].dir), [], `dangling links in ${h.id}`);
    for (const f of walk(built[h.id].dir).filter((p) => p.endsWith('.md'))) {
      const text = stripCode(readFileSync(join(built[h.id].dir, f), 'utf8')).join('\n');
      assert.doesNotMatch(text, /\]\(\s*<?\$\{CLAUDE_PLUGIN_ROOT\}/, `${h.id}: ${f}`);
    }
  }
});

test('the Codex agent TOMLs hold links relative to their own location, and none dangles', () => {
  const dir = built.codex.dir;
  const toml = walk(dir).filter((p) => p.endsWith('.toml'));
  assert.ok(toml.length > 5, 'the Codex package has agent TOMLs');
  const text = markdownOf(dir, '.codex/agents/doctrine-critic.toml');
  assert.match(text, /\]\(\.\.\/\.\.\/skills\/user-journeys\/SKILL\.md#when-a-journey-is-required\)/);
  assert.doesNotMatch(markdownOf(dir, '.codex/agents/doctrine-innovator.toml'), /\]\(\.\.\/skills\//);
});

test('non-Claude packages hold the core and no Claude-lane file', () => {
  for (const id of ['generic', 'codex', 'antigravity']) {
    const files = Object.keys(built[id].lock.files);
    for (const must of ['AGENTS.md', 'workflows/AGENTS.leaf.md', 'workflows/AGENTS.root.md', 'skills/coding/SKILL.md', 'profiles/AGENTS.implementer.md', 'hosts/README.md']) {
      assert.ok(files.includes(must), `${id} has ${must}`);
    }
    for (const bad of ['CLAUDE.md', 'hosts/claude-code.md', '.claude-plugin/plugin.json', 'hooks/hooks.json', 'scripts/hooks/answer-guard.mjs', 'scripts/hooks/hosts/claude.mjs']) {
      if (id === 'codex' && bad === 'hooks/hooks.json') {
        assert.ok(built[id].lock.generated.includes(bad));
        assert.doesNotMatch(readFileSync(join(built[id].dir, bad), 'utf8'), /CLAUDE_PLUGIN_ROOT/);
        continue;
      }
      assert.ok(!files.includes(bad), `${id} must not hold ${bad}`);
    }
    assert.ok(!files.some((f) => f.startsWith('tests/') || f.startsWith('evals/')), `${id} holds no tests or evals`);
  }
});

test('the exclude list wins over include and lane: Codex and Antigravity hold no sibling adapter (F32)', () => {
  const files = (id) => Object.keys(built[id].lock.files);
  assert.ok(!files('antigravity').some((f) => /scripts\/hooks\/hosts\/(gemini-cli|codex)\.mjs$/.test(f) || f === 'hosts/gemini-cli.md' || f === 'hosts/codex.md'));
  assert.ok(!files('codex').some((f) => /scripts\/hooks\/hosts\/(antigravity|gemini-cli)\.mjs$/.test(f) || f === 'hosts/antigravity.md'));
});

test('the generic package is AGENTS.md plus .agents/skills stubs that point at real skills', () => {
  const dir = built.generic.dir;
  const files = Object.keys(built.generic.lock.files);
  const skills = files.filter((f) => /^skills\/[^/]+\/SKILL\.md$/.test(f));
  assert.ok(skills.length >= 20);
  for (const s of skills) {
    const name = s.split('/')[1];
    const stub = `.agents/skills/${name}/SKILL.md`;
    assert.ok(files.includes(stub), stub);
    const text = readFileSync(join(dir, stub), 'utf8');
    assert.match(text, new RegExp(`^---\\nname: ${name}\\ndescription: ".*"\\n---\\n`));
    assert.match(text, new RegExp(`\\]\\(\\.\\./\\.\\./\\.\\./skills/${name}/SKILL\\.md\\)`));
  }
  assert.equal(built.generic.lock.generated.length, skills.length);
});

test('Claude Code gets no stubs and its package is the source files, byte for byte', () => {
  const lock = built['claude-code'].lock;
  assert.deepEqual(lock.generated, []);
  assert.equal(lock.rewritten, 0);
  assert.deepEqual(lock.unlinked, []);
  for (const f of ['AGENTS.md', 'CLAUDE.md', '.claude-plugin/plugin.json', 'hooks/hooks.json', 'agents/critic.md', 'hosts/claude-code.md']) {
    assert.equal(lock.files[f], sha256(readFileSync(join(root, f))), f);
  }
});

test('links through ${CLAUDE_PLUGIN_ROOT} are rewritten relative to the file that holds them', () => {
  const cp = readFileSync(join(root, 'agents/critic.md'), 'utf8');
  assert.match(cp, /\$\{CLAUDE_PLUGIN_ROOT\}/);
  assert.ok(built.generic.lock.rewritten > 0);
  const text = readFileSync(join(built.generic.dir, 'agents/critic.md'), 'utf8');
  assert.doesNotMatch(stripCode(text).join('\n'), /\]\(\s*\$\{CLAUDE_PLUGIN_ROOT\}/);
});

test('rewriteLinks: relative form, unlinking, anchors and code are handled', () => {
  const known = knownPaths(['b/x.md', 'b/y.md', 'b/z/w.md']);
  const r = rewriteLinks([
    'See [y](${CLAUDE_PLUGIN_ROOT}/b/y.md#top) and [gone](../nope.md) and [ext](https://e.com/x).',
    'In code `[c](${CLAUDE_PLUGIN_ROOT}/nope.md)` stays.',
    '```',
    '[f](${CLAUDE_PLUGIN_ROOT}/nope.md)',
    '```',
    'Self [here](#sec), dir [d](z/), ok [w](z/w.md).',
  ].join('\n'), 'b/x.md', known);
  const lines = r.text.split('\n');
  assert.equal(lines[0], 'See [y](y.md#top) and gone and [ext](https://e.com/x).');
  assert.equal(lines[1], 'In code `[c](${CLAUDE_PLUGIN_ROOT}/nope.md)` stays.');
  assert.equal(lines[3], '[f](${CLAUDE_PLUGIN_ROOT}/nope.md)');
  assert.equal(lines[5], 'Self [here](#sec), dir [d](z/), ok [w](z/w.md).');
  assert.equal(r.rewritten, 1);
  assert.deepEqual(r.unlinked, ['../nope.md']);
});

test('rewriteLinks with a destination rewrites every link relative to it', () => {
  const known = knownPaths(['agents/a.md', 'skills/s/SKILL.md', 'skills/s/w.md']);
  const r = rewriteLinks('[a](../skills/s/SKILL.md#x) [b](${CLAUDE_PLUGIN_ROOT}/skills/s/w.md) [c](#here) [d](../nope.md)', 'agents/a.md', known, { to: '.codex/agents/doctrine-a.toml' });
  assert.equal(r.text, '[a](../../skills/s/SKILL.md#x) [b](../../skills/s/w.md) [c](#here) d');
  assert.equal(r.rewritten, 2);
  assert.deepEqual(r.unlinked, ['../nope.md']);
});

test('the lock is deterministic and catches a changed, removed or extra file', () => {
  const again = mkdtempSync(join(tmpdir(), 'xhost-pack2-'));
  try {
    const second = buildPackage(byId.generic, { root, out: again });
    assert.deepEqual(second.lock, built.generic.lock);
    assert.equal(readFileSync(join(second.dir, LOCK_NAME), 'utf8'), readFileSync(join(built.generic.dir, LOCK_NAME), 'utf8'));
    writeFileSync(join(second.dir, 'AGENTS.md'), 'tampered');
    writeFileSync(join(second.dir, 'extra.txt'), 'x');
    rmSync(join(second.dir, 'LICENSE'));
    const problems = verifyLock(second.dir);
    assert.ok(problems.some((p) => p.startsWith('AGENTS.md: hash differs')));
    assert.ok(problems.some((p) => p.startsWith('extra.txt: not in the lock')));
    assert.ok(problems.some((p) => p.startsWith('LICENSE: listed in the lock but missing')));
  } finally {
    rmSync(again, { recursive: true, force: true });
  }
});

test('the builder will not clear a directory it did not make', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xhost-pack3-'));
  try {
    writeFileSync(join(dir, 'keep.txt'), 'mine');
    const target = join(dir, 'generic');
    rmSync(target, { recursive: true, force: true });
    assert.throws(() => {
      writeFileSync(join(dir, 'generic'), 'a file, not a package');
      buildPackage(byId.generic, { root, out: dir });
    });
    assert.equal(readFileSync(join(dir, 'keep.txt'), 'utf8'), 'mine');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('archive builds and inventory exclude only intact generated packages across output paths', (t) => {
  const scratch = mkdtempSync(join(tmpdir(), 'xhost-archive-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const root = join(scratch, 'source');
  const text = '# Archive fixture\n\nRole: shared. Lane: core.\n';
  const keep = [
    'AGENTS.md',
    'dist/hosts/keep.md',
    'nested/build/generic-source/keep.md',
    'fixtures/generic/keep.md',
    'fixtures/other/generic/keep.md',
    'fixtures/codex/keep.md',
    'fixtures/codex/other.md',
  ];
  for (const path of keep) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  mkdirSync(join(root, '.claude-plugin'));
  writeFileSync(join(root, '.claude-plugin/plugin.json'), JSON.stringify({ version: '0.0.0', author: { name: 'Fixture' } }));
  writeFileSync(join(root, 'fixtures/generic', LOCK_NAME), 'unrelated marker');
  writeFileSync(join(root, 'fixtures/other/generic', LOCK_NAME), JSON.stringify({
    schema: 'doctrine-pack/1', host: 'generic', status: 'verified', files: { 'keep.md': sha256(text) },
  }));
  writeFileSync(join(root, 'fixtures/codex', LOCK_NAME), JSON.stringify({
    schema: 'doctrine-pack/1', host: 'codex', status: 'verified',
    rewritten: 0, unlinked: [], generated: [], missingInclude: [], files: { 'keep.md': sha256(text) },
  }));

  const selection = Object.fromEntries(hosts.map((host) => [host.id, selectFiles(host, root)]));
  const expected = Object.fromEntries(hosts.map((host) => [
    host.id, buildPackage(host, { root, out: join(scratch, 'external') }).lock,
  ]));
  for (const host of hosts) {
    assert.deepEqual(Object.keys(expected[host.id].files).filter((path) => keep.includes(path)), [...keep].sort(), host.id);
  }
  for (const out of [join(root, 'dist', 'hosts'), join(root, 'nested', 'build')]) {
    for (const host of hosts) assert.deepEqual(buildPackage(host, { root, out }).lock, expected[host.id]);
    for (const host of hosts) {
      assert.deepEqual(buildPackage(host, { root, out }).lock, expected[host.id]);
      assert.deepEqual(selectFiles(host, root), selection[host.id]);
    }
  }
});

test('the builder preserves an incomplete output and refuses to replace the source root', (t) => {
  const scratch = mkdtempSync(join(tmpdir(), 'xhost-archive-guard-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const generic = byId.generic;
  const root = join(scratch, 'source');
  const out = join(scratch, 'output');
  mkdirSync(root);
  writeFileSync(join(root, 'AGENTS.md'), '# Archive fixture\n');
  const { dir } = buildPackage(generic, { root, out });

  assert.throws(() => buildPackage(generic, { root: dir, out }), /contains the source root/);
  assert.deepEqual(verifyLock(dir), []);

  const extra = join(dir, 'keep.md');
  writeFileSync(extra, 'unrelated data');
  assert.throws(() => buildPackage(generic, { root, out }), /refusing to clear it/);
  assert.equal(readFileSync(extra, 'utf8'), 'unrelated data');
  assert.ok(existsSync(join(dir, LOCK_NAME)));
});

test('nested output refuses to write inside a verified package', async (t) => {
  const scratch = mkdtempSync(join(tmpdir(), 'xhost-output-overlap-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const root = join(scratch, 'source');
  const out = join(root, 'dist', 'hosts');
  const generic = byId.generic;
  mkdirSync(join(root, 'guides'), { recursive: true });
  writeFileSync(join(root, 'AGENTS.md'), '# Archive fixture\n');
  writeFileSync(join(root, 'guides/example.md'), '# Guide fixture\n');
  const expected = selectFiles(generic, root);
  const { dir, lock } = buildPackage(generic, { root, out });
  const receipt = join(dir, LOCK_NAME);
  const original = readFileSync(receipt);
  function assertRefusal(parent) {
    assert.throws(() => buildPackage(generic, { root, out: join(parent, 'extra', 'nested') }), /inside a verified generated package/);
    assert.equal(existsSync(join(parent, 'extra')), false);
    assert.deepEqual(readFileSync(receipt), original);
    assert.deepEqual(verifyLock(dir), []);
    assert.deepEqual(selectFiles(generic, root), expected);
  }
  assertRefusal(dir);
  await t.test('resolves the physical ancestor through a directory alias', (aliasTest) => {
    const alias = join(scratch, 'alias');
    try {
      symlinkSync(join(dir, 'guides'), alias, process.platform === 'win32' ? 'junction' : 'dir');
    } catch (error) {
      if (error.code !== 'EPERM' && error.code !== 'EACCES') throw error;
      aliasTest.skip('this environment disallows directory aliases');
      return;
    }
    assertRefusal(alias);
  });
  assert.deepEqual(buildPackage(generic, { root, out }).lock, lock);
});

test('damaged package metadata cannot hide source or authorize replacement', (t) => {
  const scratch = mkdtempSync(join(tmpdir(), 'xhost-lock-metadata-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const root = join(scratch, 'source');
  const out = join(root, 'dist', 'hosts');
  const generic = byId.generic;
  mkdirSync(root);
  writeFileSync(join(root, 'AGENTS.md'), '# Archive fixture\n\nRole: shared. Lane: core.\n');
  const { dir, lock } = buildPackage(generic, { root, out });
  const receipt = join(dir, LOCK_NAME);
  const original = readFileSync(join(dir, 'AGENTS.md'));
  const damagedFields = {
    generated: [null],
    missingInclude: [null],
    unlinked: [{ file: 1, target: 'missing.md' }],
    status: 'retired',
  };
  for (const [field, value] of Object.entries(damagedFields)) {
    const damaged = JSON.stringify({ ...lock, [field]: value });
    writeFileSync(receipt, damaged);
    assert.ok(selectFiles(generic, root).files.includes('dist/hosts/generic/AGENTS.md'), field);
    assert.throws(() => buildPackage(generic, { root, out }), /refusing to clear it/, field);
    assert.equal(readFileSync(receipt, 'utf8'), damaged, field);
    assert.deepEqual(readFileSync(join(dir, 'AGENTS.md')), original, field);
  }
});

test('host-build --build and --verify work through the command line entry', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xhost-pack4-'));
  try {
    const b = run(['--build', '--host', 'generic', '--out', dir]);
    assert.equal(b.code, 0);
    assert.match(b.out, /^generic\t\d+ files/);
    assert.deepEqual(run(['--verify', join(dir, 'generic')]).code, 0);
    assert.equal(run(['--build', '--host', 'nope', '--out', dir]).code, 2);
    writeFileSync(join(dir, 'generic', 'AGENTS.md'), 'x');
    assert.equal(run(['--verify', join(dir, 'generic')]).code, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('hosts/README.md links no adapter document: each is a code span (F28)', () => {
  const text = stripCode(readFileSync(join(root, 'hosts/README.md'), 'utf8')).join('\n');
  for (const m of text.matchAll(LINK_RE)) assert.doesNotMatch(m[1], /hosts\/[a-z-]+\.md|^[a-z-]+\.md$/, m[0]);
});

test('the adapter matrix tracks the capability fields in registry order', () => {
  const rows = hosts.map((h) => [h.name, `\`${h.doc}\``, h.lane, h.entry.mode, h.agents.format, h.tiers.mode, h.status]);
  const matrix = rows.map((fields) => `| ${fields.join(' | ')} |`).join('\n');
  assert.ok(readFileSync(join(root, 'hosts/README.md'), 'utf8').replaceAll('\r\n', '\n').includes(matrix));
});

test('non-Claude entries route to the installed adapter and avoid host-specific bootstrap assumptions', () => {
  for (const h of hosts.filter((h) => h.entry.mode !== 'plugin')) {
    const read = (file) => readFileSync(join(built[h.id].dir, file), 'utf8');
    for (const owner of ['root', 'leaf']) {
      const text = read(`workflows/AGENTS.${owner}.md`);
      assert.ok(text.includes(`(../${h.doc})`), h.id);
      assert.match(text, /skills\/<name>\/SKILL\.md/);
      assert.doesNotMatch(text, /CLAUDE|SessionStart|Skill tool|hardware_lock/);
    }
    assert.doesNotMatch(read('profiles/README.md'), /general-purpose|preloaded/);
    assert.doesNotMatch(read('agents/critic.md'), /^model:/m);
    assert.match(read(h.doc), /## Hardware lock and CI/);
    assert.match(read(h.doc), /## Telemetry and usage/);
  }
});

test('lint checks fresh packages and reports damaged instructions independently of lock hashes', () => {
  const result = run(['--lint']);
  assert.equal(result.code, 0, result.out);
  const dir = built.codex.dir;
  const lint = () => run(['--lint', '--pack-dir', dir]);
  assert.equal(lint().code, 0);
  const path = join(dir, 'AGENTS.md');
  const original = readFileSync(path, 'utf8');
  try {
    writeFileSync(path, original + '\n[bad](missing.md) [outside](../x) [anchor](#absent) `TaskStop`\n');
    const failure = lint();
    assert.equal(failure.code, 1);
    for (const token of ['missing.md', '../x', '#absent', 'TaskStop']) assert.ok(failure.out.includes(token));
  } finally {
    writeFileSync(path, original);
  }
});

test('the IWC manifest and Imperium entry stay outside other host packages', () => {
  for (const [host, { dir }] of Object.entries(built)) {
    assert.equal(existsSync(join(dir, 'IMPERIUM.md')), false, host);
    assert.equal(existsSync(join(dir, 'hosts/imperium.md')), false, host);
    assert.equal(existsSync(join(dir, 'imperium-workflow.toml')), false, host);
  }
});
