// Repository rules of the docs checker: mapping, skill descriptions, Role cross-checks, agents, startup budgets and
// rules reachability, eval coverage and the privacy scan. Each rule has a passing and a failing fixture.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = resolve(dirname(fileURLToPath(import.meta.url)), '../../scripts/check-docs.mjs');

function run(files, extra = [], after = null) {
  const root = mkdtempSync(join(tmpdir(), 'check-docs-'));
  try {
    for (const [name, body] of Object.entries(files)) {
      const p = join(root, name);
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, typeof body === 'string' ? body : JSON.stringify(body));
    }
    const r = spawnSync(process.execPath, [script, '--root', root, ...extra], { encoding: 'utf8' });
    const res = { code: r.status, out: r.stdout + r.stderr };
    if (after) after(root, res);
    return res;
  } finally { rmSync(root, { recursive: true, force: true }); }
}

const doc = (role = 'shared', extra = '') => `# T\n\nRole: ${role}. Load when: testing.\n${extra}`;
const skill = (name, description, body = '') => `---\nname: ${name}\ndescription: "${description}"\n---\n# S\n\n${body}`;
const rootSkill = (name) => skill(name, 'Root only. Does root things.', 'Role: root. Load when: root work.\n');
const map = (entries) => ({ 'scripts/doc-map.json': { entries } });
const entry = (path, kind, target, status = 'done', more = {}) => ({ path, kind, target, status, ...more });

// ---- mapping ----------------------------------------------------------

test('mapping: every guide, workflow and profile needs an entry', () => {
  const ok = run({ 'guides/a.md': doc(), ...map([entry('guides/a.md', 'reference', null)]) });
  assert.equal(ok.code, 0, ok.out);
  const missing = run({ 'guides/a.md': doc(), 'profiles/b.md': doc('leaf'), ...map([entry('guides/a.md', 'reference', null)]) });
  assert.equal(missing.code, 1);
  assert.match(missing.out, /profiles\/b\.md:1: no scripts\/doc-map\.json entry/);
});

test('mapping: malformed entries fail', () => {
  const files = { 'guides/a.md': doc() };
  assert.match(run({ ...files, ...map([entry('guides/a.md', 'reference', null), entry('guides/gone.md', 'reference', null)]) }).out, /path does not exist/);
  assert.match(run({ ...files, ...map([entry('guides/a.md', 'rename', null)]) }).out, /kind "rename"/);
  assert.match(run({ ...files, ...map([entry('guides/a.md', 'reference', null, 'maybe')]) }).out, /status "maybe"/);
  assert.match(run({ ...files, ...map([entry('guides/a.md', 'skill', 'coding')]) }).out, /must be doctrine:/);
  assert.match(run({ ...files, ...map([entry('guides/a.md', 'reference', 'doctrine:x')]) }).out, /must be empty for a reference/);
  assert.match(run({ ...files, ...map([entry('guides/a.md', 'reference', null), entry('guides/a.md', 'reference', null)]) }).out, /duplicate path/);
  assert.match(run({ ...files, 'scripts/doc-map.json': '{oops' }).out, /invalid JSON/);
});

test('mapping: planned entries pass, and fail only in --release, listed', () => {
  const files = { 'guides/a.md': doc(), 'guides/b.md': doc(), ...map([entry('guides/a.md', 'skill', 'doctrine:coding', 'planned'), entry('guides/b.md', 'merge', 'doctrine:coding/b.md', 'planned')]) };
  assert.equal(run(files).code, 0);
  const rel = run(files, ['--release']);
  assert.equal(rel.code, 1);
  assert.match(rel.out, /planned entry \(release mode\): guides\/a\.md \(skill -> doctrine:coding\)/);
  assert.match(rel.out, /planned entry \(release mode\): guides\/b\.md \(merge -> doctrine:coding\/b\.md\)/);
});

test('mapping: done stub, skill and agent entries need a stub naming an existing target', () => {
  const stub = doc('shared', '\nMoved to skill `doctrine:x`.\n');
  const good = { 'guides/a.md': stub, 'skills/x/SKILL.md': skill('x', 'Use when x.'), ...map([entry('guides/a.md', 'stub', 'doctrine:x')]) };
  assert.equal(run(good).code, 0, run(good).out);
  assert.match(run({ ...good, 'guides/a.md': doc('shared', '\nStill here.\n') }).out, /must be a stub saying "Moved to/);
  assert.match(run({ ...good, ...map([entry('guides/a.md', 'stub', 'doctrine:y')]) }).out, /target file skills\/y\/SKILL\.md does not exist/);
  const agent = { 'profiles/AGENTS.x.md': doc('leaf', '\nMoved to agent `doctrine:x`.\n'), ...map([entry('profiles/AGENTS.x.md', 'agent', 'doctrine:x')]) };
  assert.match(run(agent).out, /target file agents\/x\.md does not exist/);
});

test('mapping: done merge entries need the target file or section', () => {
  const files = {
    'guides/a.md': doc('shared', '\nMoved to skill `doctrine:x` (Build output).\n'),
    'skills/x/SKILL.md': skill('x', 'Use when x.', '## Build output\n'),
    ...map([entry('guides/a.md', 'merge', 'doctrine:x#Build output')]),
  };
  assert.equal(run(files).code, 0, run(files).out);
  assert.match(run({ ...files, ...map([entry('guides/a.md', 'merge', 'doctrine:x#Other')]) }).out, /section "Other" not found/);
  assert.match(run({ ...files, ...map([entry('guides/a.md', 'merge', 'doctrine:x/conventions.md')]) }).out, /skills\/x\/conventions\.md does not exist/);
});

test('mapping: done references must not be whole-file stubs; section stubs are fine', () => {
  const partial = doc('shared', '\n## Rules\n\nKeep this.\n\n## Old\n\nMoved to skill `doctrine:x`.\n');
  assert.equal(run({ 'guides/a.md': partial, ...map([entry('guides/a.md', 'reference', null)]) }).code, 0);
  const whole = doc('shared', '\n## Old\n\nMoved to skill `doctrine:x`.\n');
  assert.match(run({ 'guides/a.md': whole, ...map([entry('guides/a.md', 'reference', null)]) }).out, /is a stub/);
});

test('mapping: done split and role-line entries', () => {
  const split = (role) => ({ 'skills/r/SKILL.md': rootSkill('r'), 'skills/r/stalls.md': doc(role), ...map([entry('skills/r/SKILL.md', 'split', 'doctrine:r/stalls.md')]) });
  assert.equal(run(split('shared')).code, 0, run(split('shared')).out);
  assert.match(run(split('root')).out, /split-out file must say `Role: shared`/);
  const roleLine = (body) => ({ 'skills/p/SKILL.md': body, ...map([entry('skills/p/SKILL.md', 'role-line', 'doctrine:p')]) });
  assert.equal(run(roleLine(rootSkill('p'))).code, 0);
  assert.match(run(roleLine(skill('p', 'Use when pushing.'))).out, /must say `Role: root`/);
});

// ---- skill descriptions -----------------------------------------------

test('descriptions: Root only. exactly for Role: root skills', () => {
  assert.equal(run({ 'skills/r/SKILL.md': rootSkill('r'), 'skills/s/SKILL.md': skill('s', 'Use when s.') }).code, 0);
  assert.match(run({ 'skills/r/SKILL.md': skill('r', 'Use when r.', 'Role: root. Load when: x.\n') }).out, /must start "Root only\."/);
  assert.match(run({ 'skills/s/SKILL.md': skill('s', 'Root only. Not really.', 'Role: shared. Load when: x.\n') }).out, /only a `Role: root` skill/);
});

test('descriptions: new or edited ones are at most 250 characters and start "Use when"', () => {
  assert.match(run({ 'skills/s/SKILL.md': skill('s', 'Handles s.') }).out, /must start "Use when"/);
  assert.match(run({ 'skills/s/SKILL.md': skill('s', `Use when ${'s'.repeat(250)}`) }).out, /new or edited descriptions: max 250/);
  // A description unchanged since the rule was introduced keeps the older limits; editing it ends the exemption.
  const legacy = 'Application containers and Compose services: discovery, lifecycle, checks, cleanup.';
  assert.equal(run({ 'skills/containers/SKILL.md': skill('containers', legacy) }).code, 0);
  assert.match(run({ 'skills/containers/SKILL.md': skill('containers', `${legacy} Edited.`) }).out, /must start "Use when"/);
});

test('descriptions: a planned doc-map entry skips only the "Root only." pairing', () => {
  const planned = (n) => map([entry(`skills/${n}/SKILL.md`, 'split', `doctrine:${n}/stalls.md`, 'planned')]);
  const files = { 'skills/r/SKILL.md': skill('r', 'Checkpoints.', 'Role: root. Load when: x.\n') };
  assert.match(run(files).out, /must start "Root only\."/);
  assert.equal(run({ ...files, ...planned('r') }).code, 0);
  // Length and "Use when" still apply to a pending skill.
  const long = run({ 'skills/s/SKILL.md': skill('s', `Use when ${'s'.repeat(250)}`), ...planned('s') });
  assert.match(long.out, /new or edited descriptions: max 250/);
  const prefix = run({ 'skills/s/SKILL.md': skill('s', 'Handles s.'), ...planned('s') });
  assert.match(prefix.out, /must start "Use when"/);
});

// ---- Role cross-checks ------------------------------------------------

const leafIndex = (rows, extra = '') => `# Leaf\n\nRole: leaf. Load when: x.\n\n## Leaf index\n\n| Trigger | Load | Skip unless |\n| --- | --- | --- |\n${rows}\n${extra}`;

test('roles: the leaf index names a root-only skill only in a "Never" row', () => {
  const base = { 'skills/r/SKILL.md': rootSkill('r'), 'skills/s/SKILL.md': skill('s', 'Use when s.') };
  const ok = run({ ...base, 'workflows/AGENTS.leaf.md': leafIndex('| Pushing | Never: root does it (`doctrine:r`) | |\n| Work | skill `doctrine:s` | |') });
  assert.equal(ok.code, 0, ok.out);
  const bad = run({ ...base, 'workflows/AGENTS.leaf.md': leafIndex('| Stalls | skill `doctrine:r` | |') });
  assert.match(bad.out, /workflows\/AGENTS\.leaf\.md:9: names root-only skill `doctrine:r` outside a "Never" row/);
  const pending = run({ ...base, 'workflows/AGENTS.leaf.md': leafIndex('| Stalls | skill `doctrine:r` | |'), ...map([entry('skills/r/SKILL.md', 'split', 'doctrine:r/stalls.md', 'planned'), entry('workflows/AGENTS.leaf.md', 'reference', null)]) });
  assert.equal(pending.code, 0, pending.out);
});

test('roles: the leaf index links no root-role file', () => {
  const files = { 'guides/root.md': doc('root'), 'guides/shared.md': doc('shared') };
  assert.equal(run({ ...files, 'workflows/AGENTS.leaf.md': leafIndex('| X | [s](../guides/shared.md) | |') }).code, 0);
  assert.match(run({ ...files, 'workflows/AGENTS.leaf.md': leafIndex('| X | [r](../guides/root.md) | |') }).out, /links root-only file guides\/root\.md/);
});

test('roles: a shared file links no root-role file outside a "Never" row, but may name a root skill', () => {
  const base = { 'guides/root.md': doc('root'), 'skills/r/SKILL.md': rootSkill('r') };
  const ok = run({ ...base, 'guides/other.md': doc('shared', '\nRoot uses skill `doctrine:r`.\n\n| X | Never: root reads [r](root.md) |\n') });
  assert.equal(ok.code, 0, ok.out);
  const bad = run({ ...base, 'guides/other.md': doc('shared', '\nSee [root text](root.md).\n') });
  assert.equal(bad.code, 1);
  assert.match(bad.out, /guides\/other\.md:5: links root-only file guides\/root\.md/);
  const supporting = run({ ...base, 'skills/s/SKILL.md': skill('s', 'Use when s.'), 'skills/s/part.md': doc('shared', '\nSee [root](${CLAUDE_PLUGIN_ROOT}/guides/root.md).\n') });
  assert.match(supporting.out, /skills\/s\/part\.md:5: links root-only file guides\/root\.md/);
  const rootFile = run({ ...base, 'guides/other.md': doc('root', '\nSee [root text](root.md).\n') });
  assert.equal(rootFile.code, 0, rootFile.out);
});

test('roles: a leaf profile and a Role-less file of a non-root skill link no root-role file', () => {
  const base = { 'guides/root.md': doc('root'), 'skills/r/SKILL.md': rootSkill('r') };
  const profile = run({ ...base, 'profiles/AGENTS.x.md': doc('leaf', '\nSee [root text](../guides/root.md).\n') });
  assert.equal(profile.code, 1);
  assert.match(profile.out, /profiles\/AGENTS\.x\.md:5: links root-only file guides\/root\.md/);
  const roleless = run({ ...base, 'skills/s/SKILL.md': skill('s', 'Use when s.', 'See [root](${CLAUDE_PLUGIN_ROOT}/guides/root.md).\n'), 'skills/s/more.md': '# More\n\nSee [root](${CLAUDE_PLUGIN_ROOT}/guides/root.md).\n' });
  assert.match(roleless.out, /skills\/s\/SKILL\.md:\d+: links root-only file guides\/root\.md/);
  assert.match(roleless.out, /skills\/s\/more\.md:3: links root-only file guides\/root\.md/);
  // A Role-less file of a root skill is root text and may link root files.
  const rootSkillFile = run({ ...base, 'skills/r/more.md': '# More\n\nSee [root](../../guides/root.md).\n' });
  assert.equal(rootSkillFile.code, 0, rootSkillFile.out);
});

// ---- agents -----------------------------------------------------------

const agent = (fm, bodyText = 'Role: leaf. Load when: dispatched as this agent.\n\nDo the work.\n') => `---\n${fm}\n---\n# Agent\n\n${bodyText}`;
const okFm = 'name: implementer\ntier: specialist\ndescription: "Doctrine leaf: implements an assigned change; returns a doctrine-result block."';

test('agents: a valid agent passes; skills may preload shared skills', () => {
  const r = run({ 'skills/s/SKILL.md': skill('s', 'Use when s.'), 'agents/implementer.md': agent(`${okFm}\nskills: [s]`) });
  assert.equal(r.code, 0, r.out);
});

test('agents: the default tier is economy or specialist, never frontier or missing', () => {
  const one = (fm) => run({ 'agents/implementer.md': agent(fm) });
  for (const tier of ['economy', 'specialist']) assert.equal(one(okFm.replace('tier: specialist', `tier: ${tier}`)).code, 0, tier);
  const frontier = one(okFm.replace('tier: specialist', 'tier: frontier'));
  assert.notEqual(frontier.code, 0);
  assert.match(frontier.out, /`tier` must be one of economy, specialist \(got "frontier"\); frontier and a missing tier are not allowed as a default/);
  assert.match(one(okFm.replace('tier: specialist\n', '')).out, /\(got none\)/);
});

test('agents: frontmatter rules', () => {
  const one = (fm, name = 'implementer') => run({ [`agents/${name}.md`]: agent(fm) }).out;
  assert.match(one(okFm.replace('name: implementer', 'name: builder')), /does not equal file stem "implementer"/);
  assert.match(one(okFm.replace('name: implementer', 'name: Big_Agent'), 'Big_Agent'), /not kebab-case/);
  assert.match(one('name: implementer\ndescription: Doctrine leaf; implements\n  over two lines; returns x.'), /must be one line/);
  assert.match(one(`name: implementer\ndescription: "Doctrine leaf: ${'x'.repeat(200)}"`), /max 200/);
  assert.match(one('name: implementer\ndescription: "Implements changes; returns x."'), /must start "Doctrine leaf:"/);
  assert.match(one(`${okFm}\ntools: Read`), /key `tools` is not allowed/);
  assert.match(one(`${okFm}\neffort: high`), /key `effort` is not allowed/);
  assert.match(one('name: implementer'), /description` missing/);
});

test('agents: body must say Role: leaf. and name no root-only skill', () => {
  const files = { 'skills/r/SKILL.md': rootSkill('r'), 'skills/s/SKILL.md': skill('s', 'Use when s.') };
  assert.match(run({ ...files, 'agents/implementer.md': agent(okFm, 'Role: root. Load when: x.\n') }).out, /must carry `Role: leaf\.`/);
  assert.match(run({ ...files, 'agents/implementer.md': agent(okFm, 'No role.\n') }).out, /must carry `Role: leaf\.`/);
  assert.match(run({ ...files, 'agents/implementer.md': agent(okFm, 'Role: leaf. Load when: x.\n\nLoad skill `doctrine:r`.\n') }).out, /names root-only skill `doctrine:r`/);
  assert.match(run({ ...files, 'agents/implementer.md': agent(`${okFm}\nskills:\n  - r`) }).out, /preloads root-only skill "r"/);
  assert.match(run({ ...files, 'agents/implementer.md': agent(`${okFm}\nskills: [nope]`) }).out, /preloads unknown skill "nope"/);
});

// ---- budgets ----------------------------------------------------------

test('budgets: leaf startup text', () => {
  const fill = (n) => `# T\n\n${'x'.repeat(n)}\n`;
  const files = { 'workflows/AGENTS.leaf.md': doc('leaf', '\n## Leaf index\n'), 'CLAUDE.md': fill(1000), 'AGENTS.md': fill(9000) };
  assert.equal(run(files).code, 0);
  assert.match(run({ ...files, 'profiles/AGENTS.big.md': doc('leaf', 'x'.repeat(8000)) }).out, /leaf startup Doctrine text is \d+ chars \(budget 17770\)/);
});

test('budgets: root startup text uses the largest personality', () => {
  // A stand-in loader: each part is 4,500 characters, the persona part sized by the selected personality file.
  const hook = `import fs from 'node:fs';
export function handle(input, env, opts) {
  let n = 4500;
  if (opts.part === 'persona' && env.CLAUDE_PLUGIN_OPTION_PERSONALITY) n = fs.readFileSync(env.CLAUDE_PLUGIN_ROOT + '/personalities/' + env.CLAUDE_PLUGIN_OPTION_PERSONALITY, 'utf8').length;
  return { hookSpecificOutput: { additionalContext: 'x'.repeat(n) } };
}
`;
  const files = { 'scripts/hooks/session-start.mjs': hook, 'personalities/small.md': 'x'.repeat(100) };
  assert.equal(run(files).code, 0, run(files).out);
  const big = run({ ...files, 'personalities/huge.md': 'x'.repeat(9000) });
  assert.equal(big.code, 0, `three parts of 4,500 and a 9,000 persona: 22,500 is within 23,850\n${big.out}`);
  const over = run({ ...files, 'personalities/huge.md': 'x'.repeat(9000), 'AGENTS.md': `# A\n\n${'x'.repeat(4000)}\n` });
  assert.match(over.out, /root startup Doctrine text is \d+ chars with personality huge\.md \(budget \d+\)/);
});

test('budgets: root startup text does not depend on the checkout path', () => {
  // The stand-in names the plugin root twice, as the real workflow and instructions parts do.
  const hook = `export function handle(input, env) {
  const root = env.CLAUDE_PLUGIN_ROOT.split(String.fromCharCode(92)).join('/');
  return { hookSpecificOutput: { additionalContext: 'x'.repeat(24000) + root + ' ' + root } };
}
`;
  const measure = (root) => {
    mkdirSync(join(root, 'scripts/hooks'), { recursive: true });
    writeFileSync(join(root, 'scripts/hooks/session-start.mjs'), hook);
    const r = spawnSync(process.execPath, [script, '--root', root], { encoding: 'utf8' });
    return /root startup Doctrine text is (\d+) chars/.exec(r.stdout)?.[1];
  };
  const base = mkdtempSync(join(tmpdir(), 'check-docs-'));
  try {
    const short = measure(join(base, 's'));
    const long = measure(join(base, 'a-much-longer-checkout-directory-name', 'nested-further'));
    assert.ok(short, 'measurement reported');
    assert.equal(long, short, 'same total at a short and a long checkout path');
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('budgets: skill and agent description totals', () => {
  const skills = {};
  for (let i = 0; i < 16; i++) skills[`skills/s${i}/SKILL.md`] = skill(`s${i}`, `Use when ${'x'.repeat(230)}`);
  assert.match(run(skills).out, /skill descriptions total \d+ chars \(budget 3600\)/);
  const agents = {};
  for (let i = 0; i < 11; i++) agents[`agents/a${i}.md`] = agent(`name: a${i}\ndescription: "Doctrine leaf: ${'x'.repeat(170)}; returns x."`);
  assert.match(run(agents).out, /agent descriptions total \d+ chars \(budget 2000\)/);
});

// ---- rules reachability -----------------------------------------------

const rules = (list) => ({ 'tests/rules-baseline.json': { rules: list.map(([file, text]) => ({ file, text })) } });

test('rules: a baseline sentence must appear in a file reachable from the entrances', () => {
  const files = {
    'CLAUDE.md': '# C\n\n@AGENTS.md\n',
    'AGENTS.md': '# A\n\nSee [v](guides/v.md) and skill `doctrine:s`.\n',
    'guides/v.md': doc('shared', '\nNever  report failure\nas [success](x.md).\n'),
    'guides/x.md': doc(),
    'skills/s/SKILL.md': skill('s', 'Use when s.', 'Always commit.\n'),
    'guides/orphan.md': doc('shared', '\nOnly orphans say this.\n'),
  };
  const ok = run({ ...files, ...rules([['guides/v.md', 'Never report failure as success.'], ['skills/s/SKILL.md', 'Always commit.']]) });
  assert.equal(ok.code, 0, ok.out);
  const lost = run({ ...files, ...rules([['guides/old.md', 'You must keep this rule.']]) });
  assert.match(lost.out, /guides\/old\.md:1: rule reachable from CLAUDE\.md or AGENTS\.md or IMPERIUM\.md 0 of 1 time\(s\)/);
  const orphan = run({ ...files, ...rules([['guides/orphan.md', 'Only orphans say this.']]) });
  assert.match(orphan.out, /0 of 1 time\(s\)/);
});

test('rules: a linked role-bearing support page contributes its rules', () => {
  const files = {
    'AGENTS.md': '# A\n\nSee [publication](skills/swarm/train-publication.md).\n',
    'skills/swarm/train-publication.md': '# Publication\n\nRole: root. Lane: core. Load when: publishing a swarm train.\n\nThe workflow never pushes to a protected branch.\n',
    ...rules([['skills/swarm/train-publication.md', 'The workflow never pushes to a protected branch.']]),
  };
  assert.equal(run(files).code, 0, run(files).out);

  const withoutRole = {
    ...files,
    'skills/swarm/train-publication.md': '# Publication\n\nThe workflow never pushes to a protected branch.\n',
  };
  assert.match(run(withoutRole).out, /skills\/swarm\/train-publication\.md:1: rule reachable from .* 0 of 1 time\(s\)/);
});

test('rules: a repeated rule must keep every copy', () => {
  const copy = doc('shared', '\nRoot only; leaves skip.\n');
  const files = {
    'AGENTS.md': '# A\n\n[a](guides/a.md) [b](guides/b.md) [c](guides/c.md)\n',
    'guides/a.md': copy, 'guides/b.md': copy, 'guides/c.md': copy,
    ...rules([['guides/a.md', 'Root only; leaves skip.'], ['guides/b.md', 'Root only; leaves skip.'], ['guides/c.md', 'Root only; leaves skip.']]),
  };
  assert.equal(run(files).code, 0, run(files).out);
  const deleted = run({ ...files, 'guides/b.md': doc('shared', '\nSomething else.\n') });
  assert.equal(deleted.code, 1);
  assert.match(deleted.out, /guides\/b\.md:1: rule reachable from CLAUDE\.md or AGENTS\.md or IMPERIUM\.md 2 of 3 time\(s\).*Root only; leaves skip\./);
});

test('rules: a short rule does not match inside a longer sentence', () => {
  const base = { 'AGENTS.md': '# A\n\nDo not poll the queue while a job runs.\n', ...rules([['AGENTS.md', 'Do not poll.']]) };
  assert.match(run(base).out, /0 of 1 time\(s\).*"Do not poll\."/);
  assert.equal(run({ ...base, 'AGENTS.md': '# A\n\nWait for the event. Do not poll.\n' }).code, 0);
});

test('rules: the baseline covers reachable Role files outside the doc directories', () => {
  const files = {
    'AGENTS.md': '# A\n\nSee [lessons](learning/README.md) and [notes](notes.md).\n',
    'learning/README.md': doc('root', '\nNever edit a lesson in place.\n'),
    'notes.md': '# Notes\n\nNever mind this human note.\n',
  };
  run(files, ['--write-rules-baseline'], (root, res) => {
    assert.equal(res.code, 0, res.out);
    const b = JSON.parse(readFileSync(join(root, 'tests/rules-baseline.json'), 'utf8'));
    assert.deepEqual(b.rules.map((r) => r.file), ['learning/README.md'], 'a reachable file without a Role line holds no rules');
  });
});

// ---- inputs that must exist -------------------------------------------

test('inputs: a plugin checkout needs the doc-map, the rules baseline and the SessionStart script', () => {
  const inputs = {
    '.claude-plugin/plugin.json': '{"name":"p"}',
    'scripts/doc-map.json': '{"entries":[]}',
    'tests/rules-baseline.json': '{"rules":[]}',
    'scripts/hooks/session-start.mjs': 'export function handle() { return null; }\n',
    'evals/README.md': '# Evals\n\n## Skill coverage exemptions\n',
  };
  assert.equal(run(inputs).code, 0, run(inputs).out);
  for (const f of ['scripts/doc-map.json', 'tests/rules-baseline.json', 'scripts/hooks/session-start.mjs', 'evals/README.md']) {
    const rest = { ...inputs };
    delete rest[f];
    const r = run(rest);
    assert.equal(r.code, 1, f);
    assert.match(r.out, new RegExp(`${f.replace(/[./]/g, '\\$&')}:1: missing: a plugin checkout needs this file`));
  }
});

test('inputs: the leaf entrance must have its Leaf index section, and its whole text is role-checked', () => {
  const missing = run({ 'workflows/AGENTS.leaf.md': doc('leaf', '\n## Other\n') });
  assert.match(missing.out, /"## Leaf index" section missing/);
  const base = { 'skills/r/SKILL.md': rootSkill('r') };
  const step = run({ ...base, 'workflows/AGENTS.leaf.md': leafIndex('| X | Y | |', '\n## Return\n\n1. Apply skill `doctrine:r` when stalled.\n') });
  assert.match(step.out, /workflows\/AGENTS\.leaf\.md:13: names root-only skill `doctrine:r` outside a "Never" row/);
});

test('rules: --write-rules-baseline records the normative sentences of reachable files', () => {
  const files = {
    'AGENTS.md': '# A\n\nNever push. Plain sentence. You must [read](guides/v.md) first.\n\n| Row | Do not skip |\n| --- | --- |\n',
    'guides/v.md': doc('shared', '\nAlways test.\n'),
    'guides/orphan.md': doc('shared', '\nNever seen.\n'),
  };
  run(files, ['--write-rules-baseline'], (root, res) => {
    assert.equal(res.code, 0, res.out);
    const b = JSON.parse(readFileSync(join(root, 'tests/rules-baseline.json'), 'utf8'));
    assert.deepEqual(b.rules.map((r) => `${r.file}: ${r.text}`), [
      'AGENTS.md: Never push.',
      'AGENTS.md: You must read first.',
      'AGENTS.md: Do not skip',
      'guides/v.md: Always test.',
    ]);
  });
});

// ---- eval coverage ----------------------------------------------------

const evalsReadme = (rows) => `# Evals\n\n## Skill coverage exemptions\n\n| Skill | Reason |\n| --- | --- |\n${rows}\n\n## Later\n\n| \`b\` | outside the section |\n`;

test('evals: every skill needs a trigger case or an exemption with a reason', () => {
  const base = { 'skills/a/SKILL.md': skill('a', 'Use when a.'), 'skills/b/SKILL.md': skill('b', 'Use when b.'), 'evals/a-skill/prompt.md': 'x' };
  const ok = run({ ...base, 'evals/README.md': evalsReadme('| `b` | needs a scaffold |') });
  assert.equal(ok.code, 0, ok.out);
  const missing = run({ ...base, 'evals/README.md': evalsReadme('') });
  assert.match(missing.out, /skills\/b\/SKILL\.md:1: skill "b" has no evals\/b-skill case and no exemption/);
  const noReason = run({ ...base, 'evals/README.md': evalsReadme('| `b` | |') });
  assert.match(noReason.out, /evals\/README\.md:7: exemption for "b" has no reason/);
});

test('evals: an exemption for a covered or unknown skill fails, and the section must exist', () => {
  const base = { 'skills/a/SKILL.md': skill('a', 'Use when a.'), 'evals/a-skill/prompt.md': 'x' };
  assert.match(run({ ...base, 'evals/README.md': evalsReadme('| `a` | old |') }).out, /exemption for "a", which has an evals\/a-skill case/);
  assert.match(run({ ...base, 'evals/README.md': evalsReadme('| `zz` | gone |') }).out, /exemption for unknown skill "zz"/);
  assert.match(run({ ...base, 'evals/README.md': '# Evals\n' }).out, /"## Skill coverage exemptions" section missing/);
});

// ---- privacy of committed learning ------------------------------------

test('privacy: the failure catalog holds no email, token, key or real home path', () => {
  const cat = (line) => ({ 'learning/failure-catalog.md': `# Catalog\n\n${line}\n` });
  for (const line of [
    'Seen in C:\\Users\\alice\\repo\\build.log',
    'Path C:/Users/alice/AppData/Local/Temp/x',
    'Ran in /home/bob/src/app',
    'WSL path /mnt/c/Users/alice/repo',
    'Mailed git@company.io about it',
    'Log at `/Users/carol/Library/Logs/x`',
    'Reported by dev.person@company.io',
    'Token ghp_abcdefghijklmnopqrstuvwxyz0123456789',
    'Key AKIAABCDEFGHIJKLMNOP leaked',
    'Key sk-ant-api03-abcdefghijklmnopqrstuv',
    '-----BEGIN OPENSSH PRIVATE KEY-----',
  ]) {
    const r = run(cat(line));
    assert.equal(r.code, 1, line);
    assert.match(r.out, /learning\/failure-catalog\.md:3: .* in committed learning/, line);
  }
  for (const line of [
    'Seen in C:\\Users\\<user>\\repo',
    'Path C:/Users/user/.claude/plugins/data',
    'Ran in /home/$USER/src and %USERPROFILE%',
    'Path C:/Users/%USERNAME%/x and /Users/<name>/x',
    'Commit email test@example.invalid or a@example.com',
    'Package @types/node and `skills/x/SKILL.md`',
    'Literal C:/Users/alice/x <!-- example-path -->',
    'A relative repo/home/alice path is fine',
    'Remote git@github.com:org/repo.git and ssh://git@gitlab.com:22/x',
    'WSL path /mnt/c/Users/<user>/repo',
  ]) {
    const r = run(cat(line));
    assert.equal(r.code, 0, `${line}\n${r.out}`);
  }
});
