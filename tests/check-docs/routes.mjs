// Startup routes: what each trigger of the always-loaded files routes to. Every index row is keyed by its file and
// normalised trigger text and records the routes of its Load cells (link targets with anchors, doctrine skills with
// the sections named after them); every other paragraph or bullet is keyed by its file and first words. The snapshot
// in tests/startup-routes.json must match exactly, so dropping a row, retargeting it, or narrowing or rewording its
// trigger fails until the snapshot is regenerated and the diff reviewed:
//   UPDATE_ROUTES=1 node --test tests/check-docs/routes.mjs
// Commit the regenerated snapshot with the change, and record reworded triggers in tests/startup-routes-mapping.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripCode } from '../../scripts/check-docs.mjs';
import { checkRules } from '../../scripts/check-docs/rules.mjs';
import { roleOf, section, slugify } from '../../scripts/check-docs/markdown.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SNAPSHOT = join(ROOT, 'tests/startup-routes.json');
// The always-loaded files.
export const FILES = ['CLAUDE.md', 'IMPERIUM.md', 'AGENTS.md', 'workflows/AGENTS.leaf.md', 'workflows/AGENTS.root.md'];
const LINK = /\[[^\]]*\]\(([^)\s]+)\)/g;
const SKILL = /doctrine:([a-z0-9]+(?:-[a-z0-9]+)*)`?(?: \(([^)]*)\))?/g;
const readRepo = (f) => readFileSync(join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');

/** Routes of a text: `path#anchor` for links (`${CLAUDE_PLUGIN_ROOT}` is the repository root) and
 *  `doctrine:<skill>#<section>` (or bare `doctrine:<skill>`) for skill mentions. */
export function routesOf(file, text) {
  const out = new Set();
  const plain = stripCode(text).join('\n');
  for (const m of plain.matchAll(LINK)) {
    const [p, anchor] = m[1].replace('${CLAUDE_PLUGIN_ROOT}/', '/').split('#');
    if (/^[a-z]+:/i.test(p)) continue;
    const rel = p === '' ? file : p.startsWith('/') ? p.slice(1) : posix.normalize(posix.join(posix.dirname(file), p));
    out.add(anchor ? `${rel}#${anchor}` : rel);
  }
  for (const m of text.matchAll(SKILL)) {
    const sections = (m[2] ?? '').split(/[;,]/).map((s) => s.trim()).filter((s) => s && !s.includes('['));
    if (!sections.length) out.add(`doctrine:${m[1]}`);
    for (const s of sections) out.add(`doctrine:${m[1]}#${s.toLowerCase()}`);
  }
  return [...out].sort();
}

/** Trigger or prose key: link and code markup removed, lowercased, whitespace collapsed. */
export const normalise = (s) => s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

/** One entry per index row (`row`) and per other paragraph or bullet with routes (`prose`), in file order. */
export function startupRoutes(read = readRepo) {
  const entries = [];
  for (const file of FILES) {
    const units = [];
    let cur = null;
    const flush = () => { if (cur) units.push(cur); cur = null; };
    for (const line of read(file).split('\n')) {
      if (/^\s*\|/.test(line)) {
        flush();
        if (/^\s*\|[\s:|-]+\|?\s*$/.test(line)) continue;
        const cells = line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim());
        if (cells[0] === 'Trigger') continue;
        units.push({ kind: 'row', key: normalise(cells[0]), text: cells.slice(1).join(' | ') });
      } else if (!line.trim() || /^#/.test(line)) flush();
      else if (/^\s*(?:[-*+]|\d+[.)])\s/.test(line) || !cur) { flush(); cur = { kind: 'prose', key: null, text: line }; }
      else cur.text += ` ${line}`;
    }
    flush();
    const seen = new Map();
    for (const u of units) {
      const routes = routesOf(file, u.text);
      if (u.kind === 'prose') {
        if (!routes.length) continue;
        u.key = normalise(u.text.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').replace(/<a [^>]*><\/a>/g, '')).split(' ').slice(0, 6).join(' ');
      }
      const id = `${file} ${u.kind}: ${u.key}`;
      const n = (seen.get(id) ?? 0) + 1;
      seen.set(id, n);
      entries.push({ file, kind: u.kind, key: n > 1 ? `${u.key} (#${n})` : u.key, routes });
    }
  }
  return entries;
}

/** Differences between a snapshot and the current entries, as readable lines; empty when equal. */
export function compareRoutes(want, now) {
  const id = (e) => `${e.file} ${e.kind} "${e.key}"`;
  const a = new Map(want.map((e) => [id(e), e.routes.join(', ')]));
  const b = new Map(now.map((e) => [id(e), e.routes.join(', ')]));
  const out = [];
  for (const [k, v] of a) {
    if (!b.has(k)) out.push(`missing: ${k} -> ${v}`);
    else if (b.get(k) !== v) out.push(`retargeted: ${k}: ${v} -> ${b.get(k)}`);
  }
  for (const [k, v] of b) if (!a.has(k)) out.push(`new or reworded: ${k} -> ${v}`);
  return out;
}

test('startup routes: every trigger keeps its routes (regenerate with UPDATE_ROUTES=1 after a reviewed change)', () => {
  const now = startupRoutes();
  if (process.env.UPDATE_ROUTES) writeFileSync(SNAPSHOT, `${JSON.stringify(now, null, 2)}\n`);
  const diff = compareRoutes(JSON.parse(readFileSync(SNAPSHOT, 'utf8')), now);
  assert.deepEqual(diff, [], `startup routes changed:\n${diff.join('\n')}`);
});

test('startup routes: links resolve and skill sections are collected', () => {
  const r = routesOf('workflows/AGENTS.leaf.md', 'See [a](../guides/x.md#y), [self](#z), [root](AGENTS.root.md) and skill `doctrine:coding` (Apply these rules; writing) or `doctrine:git-usage`.');
  assert.deepEqual(r, ['doctrine:coding#apply these rules', 'doctrine:coding#writing', 'doctrine:git-usage', 'guides/x.md#y', 'workflows/AGENTS.leaf.md#z', 'workflows/AGENTS.root.md']);
});

// Each mutation must be detected, including drops of rows whose targets also appear elsewhere.
const MUTATIONS = {
  'drop root Feature PRs row': ['workflows/AGENTS.root.md', (t) => t.replace(/^\| Feature PRs.*\n/m, '')],
  'drop root Delegating row': ['workflows/AGENTS.root.md', (t) => t.replace(/^\| Delegating.*\n/m, '')],
  'drop leaf Running checks row': ['workflows/AGENTS.leaf.md', (t) => t.replace(/^\| Running checks.*\n/m, '')],
  'drop leaf Stalls row': ['workflows/AGENTS.leaf.md', (t) => t.replace(/^\| Stalls.*\n/m, '')],
  'swap leaf containers and configuration targets': ['workflows/AGENTS.leaf.md', (t) => t.replace('`doctrine:containers`', 'TMP').replace('`doctrine:environment-configuration`', '`doctrine:containers`').replace('TMP', '`doctrine:environment-configuration`')],
  'narrow leaf coding trigger': ['workflows/AGENTS.leaf.md', (t) => t.replace('Changing or reviewing code, new functions or modules', 'Renaming variables')],
  'drop leaf debugging row': ['workflows/AGENTS.leaf.md', (t) => t.replace(/^\| Incorrect behavior.*\n/m, '')],
  'drop leaf architecture row': ['workflows/AGENTS.leaf.md', (t) => t.replace(/^\| Architecture.*\n/m, '')],
  'unlink leaf PR text': ['workflows/AGENTS.leaf.md', (t) => t.replace(/\[read PR bodies back, report mismatches\]\([^)]+\)/, 'read PR bodies back, report mismatches')],
  'unlink root process cleanup': ['workflows/AGENTS.root.md', (t) => t.replace(/\[process cleanup\]\([^)]*\)/, 'process cleanup')],
  'drop root Shared owners line': ['workflows/AGENTS.root.md', (t) => t.replace(/^Shared owners:.*\n/m, '')],
};
for (const [name, [file, mutate]] of Object.entries(MUTATIONS)) {
  test(`startup routes: detects mutation "${name}"`, () => {
    const before = readRepo(file);
    const after = mutate(before);
    assert.notEqual(after, before, 'mutation must apply to the current text');
    const diff = compareRoutes(startupRoutes(), startupRoutes((f) => (f === file ? after : readRepo(f))));
    assert.ok(diff.length > 0, `mutation "${name}" was not detected`);
  });
}

// These request interpretations are fixtures for the prose index. There is no runtime keyword matcher.
const REQUESTS = [
  {
    name: "product scope",
    request: ["Choose a first release scope from the three stakeholder requests.", "product scope", "doctrine:architecture"],
    nearMiss: ["Translate these three stakeholder requests.", "non-code personal work", "doctrine:everyday-tasks"],
  },
  {
    name: "service operations",
    request: ["Assess readiness for this planned service change using the rollout and rollback plan I supplied.", "change readiness", "doctrine:operations"],
    nearMiss: ["Compare the cost of three external deployment providers.", "comparing external options", "doctrine:research"],
  },
  {
    name: "DNS diagnosis",
    request: ["Diagnose this DNS failure using the resolver trace I supplied.", "dns/address/route/reachability", "skills/operations/infrastructure.md"],
    companions: [["incorrect behavior", "doctrine:debugging"]],
    mutation: "drop leaf debugging row",
    nearMiss: ["Diagnose why this local test runner cannot find its fixture.", "incorrect behavior", "doctrine:debugging"],
  },
  {
    name: "network design",
    request: ["Design the proposed office network using this address plan.", "network design/review", "skills/operations/infrastructure.md"],
    companions: [["design decisions", "doctrine:architecture"]],
    mutation: "drop leaf architecture row",
    nearMiss: ["Review the selection criteria for the installer UI.", "ui implementation", "doctrine:user-journeys"],
  },
  {
    name: "network design assessment",
    request: ["Assess the proposed office network topology and address plan I supplied.", "network design/review", "skills/operations/infrastructure.md"],
    companions: [["design decisions", "doctrine:architecture"]],
    mutation: "drop leaf architecture row",
    nearMiss: ["Review the installer UI layout.", "ui implementation", "doctrine:user-journeys"],
  },
  {
    name: "supplied network configuration review",
    request: ["Review the supplied switch configuration excerpts for missing references before the planned change.", "supplied network config", "skills/operations/infrastructure.md"],
    nearMiss: ["Review the environment variable names in this application's configuration.", "configuration or secrets", "doctrine:environment-configuration"],
  },
  {
    name: "defensive review",
    request: ["Review this handler's authorization boundaries with the supplied roles.", "authorization boundar", "doctrine:security-assessment"],
    nearMiss: ["Review this handler's naming and readability.", "changing or reviewing code", "doctrine:coding#apply these rules"],
  },
  {
    name: "component code review",
    request: ["Review hydration in the code for this web component.", "changing or reviewing code", "doctrine:coding#apply these rules"],
    follow: [["when designing, building or reviewing a user interface", "skills/coding/ui-design.md"]],
    nearMiss: ["Diagnose the background job failure using its log.", "incorrect behavior", "doctrine:debugging"],
  },
  {
    name: "rendering evidence review",
    request: ["Review the layout shift visible in these supplied initial and hydrated screenshots.", "ui implementation", "doctrine:user-journeys"],
    follow: [["They complement", "skills/coding/ui-design.md"]],
    nearMiss: ["Translate the report on layout shifts for the partner.", "partner communications", "doctrine:everyday-tasks"],
  },
  {
    name: "supplied video manifest review",
    request: ["Check caption placements in this supplied edit manifest. There is no playable footage.", "edit/caption manifest review", "doctrine:media-analysis"],
    nearMiss: ["Summarize the transcript as text.", "non-code personal work", "doctrine:everyday-tasks"],
  },
  {
    name: "supplied video timebase without footage or manifest",
    request: ["Check the declared frame rate against these supplied video timestamps. I have neither a manifest nor playable footage.", "supplied video timebase", "doctrine:media-analysis"],
    nearMiss: ["Check this CSV timestamp column for missing values.", "datasets", "doctrine:data-analysis"],
  },
  {
    name: "actual video inspection",
    request: ["Watch the attached video and report when the visual transition occurs.", "actual images, audio or video", "doctrine:media-analysis"],
    follow: [["[Video](video.md): moving-image content", "skills/media-analysis/video.md"]],
    nearMiss: ["Summarize the supplied transcript without checking timing or footage.", "non-code personal work", "doctrine:everyday-tasks"],
  },
  {
    name: "business decision",
    request: ["Draft the partner proposal for our project from these approved terms.", "business decisions", "doctrine:everyday-tasks"],
    nearMiss: ["Design the partner integration migration to the new API contract.", "interface migrations", "doctrine:architecture"],
  },
  {
    name: "commercial narrative",
    request: ["Write an internal commercial narrative from these approved sales figures.", "commercial narratives", "doctrine:everyday-tasks"],
    nearMiss: ["Check for outliers in these sales figures.", "statistical claims", "doctrine:data-analysis"],
  },
  {
    name: "documentation review",
    request: ["Audit the generated API reference against its source.", "generated references", "skills/coding/writing.md"],
    nearMiss: ["Review the API implementation for error handling.", "changing or reviewing code", "doctrine:coding#apply these rules"],
  },
  {
    name: "project how-to handoff",
    request: ["Tell me how to move our build artifacts to the new bucket; do not do it yet.", "how-to handoff", "skills/coding/writing.md"],
    nearMiss: ["Draft the partner proposal for our project.", "business decisions", "doctrine:everyday-tasks"],
  },
  {
    name: "repository onboarding",
    request: ["Find the startup command and explain the layout of this repository I am joining.", "first work in a new repo", "skills/coding/onboarding.md"],
    nearMiss: ["Review the release note prose in this repository.", "docs, specs, reports", "skills/coding/writing.md"],
  },
  {
    name: "explicit package manager identification",
    request: ["Which package manager does this repository use? Its lockfiles disagree.", "package manager identification request", "skills/coding/onboarding.md"],
    nearMiss: ["Update this repository’s CI job to test on Windows.", "github actions workflows", "doctrine:github-actions"],
  },
  {
    name: "host installed-copy inquiry",
    request: ["Which of the two existing installs is my host currently loading?", "host installed-copy inquiry", "skills/coding/onboarding.md"],
    nearMiss: ["Update this repository's CI job to test on Windows.", "github actions workflows", "doctrine:github-actions"],
  },
  {
    name: "inherited convention audit",
    request: ["Audit this existing repository diff against inherited naming and test conventions.", "inherited convention audit", "skills/coding/onboarding.md"],
    nearMiss: ["Review the function's error handling.", "changing or reviewing code", "doctrine:coding#apply these rules"],
  },
  {
    name: "component list",
    request: ["Which skills, agents and hooks do I have, which are on, and were they ever evaluated?", "component list", "skills/coding/onboarding.md"],
    nearMiss: ["Is this third-party plugin safe to enable?", "private vulnerability intake", "doctrine:security-assessment"],
  },
  {
    name: "framework tests",
    request: ["Choose a replacement fixture for the framework integration test.", "fixture substitution", "skills/coding/patterns/README.md"],
    nearMiss: ["Fix a typo in the test's failure message.", "changing or reviewing code", "doctrine:coding#apply these rules"],
  },
  {
    name: "focused CTest rerun",
    request: ["Rerun only the named CTest case from this suite.", "focused ctest reruns", "skills/coding/patterns/README.md"],
    companions: [["running checks or reporting results", "guides/validation.md#shared-validation-rules"]],
    mutation: "drop leaf Running checks row",
    nearMiss: ["Check whether the report includes the observed version.", "running checks or reporting results", "guides/validation.md#shared-validation-rules"],
  },
  {
    name: "SQL plan review",
    request: ["Review this supplied query plan and tell me if it uses the index.", "database query plan", "skills/coding/languages/sql.md"],
    nearMiss: ["Review the scope and timing of our product launch plan.", "product scope", "doctrine:architecture"],
  },
  {
    name: "database storage design",
    request: ["Design storage for this database and use the table and retention evidence I supplied.", "storage design", "skills/coding/languages/sql.md"],
    nearMiss: ["Design an archive for the project's PDF files.", "design decisions", "doctrine:architecture"],
  },
  {
    name: "routine reversible schema or ORM transition",
    request: ["Rehearse the routine reversible schema rollout for a renamed ORM field before release.", "routine reversible schema/orm transition", "skills/operations/migrations.md"],
    nearMiss: ["Compare the compatibility tradeoffs of two API contract designs.", "design decisions", "doctrine:architecture"],
  },
  {
    name: "application cache correctness",
    request: ["Review whether this application's cache invalidates after writes.", "application cache correctness", "skills/coding/performance.md"],
    nearMiss: ["Review the ordinary preference loader’s persistence and error handling.", "changing or reviewing code", "doctrine:coding#apply these rules"],
  },
  {
    name: "build diagnosis",
    request: ["Diagnose the compiler failure shown in this build log.", "incorrect behavior", "doctrine:debugging"],
    nearMiss: ["Design a package boundary that supports both builds.", "design decisions", "doctrine:architecture"],
  },
  {
    name: "language testing",
    request: ["Choose the unit tests for this new behavior and rerun the missing case.", "deliverables; tests", "doctrine:coding#validation and completion"],
    nearMiss: ["Write a partner follow-up about the tests' findings.", "partner communications", "doctrine:everyday-tasks"],
  },
  {
    name: "language review",
    request: ["Review resource ownership and errors in these new Go functions.", "changing or reviewing code", "doctrine:coding#apply these rules"],
    follow: [["Load the [language guide]", "skills/coding/languages/README.md"], ["| Go |", "skills/coding/languages/go.md", "Index"]],
    nearMiss: ["Edit the explanation of the resource policy for the partner.", "partner communications", "doctrine:everyday-tasks"],
  },
  {
    name: "experience walkthrough",
    request: ["Walk the checkout form with a keyboard and screen reader.", "journey walks", "doctrine:user-journeys"],
    nearMiss: ["Compare external screen reader accessibility benchmarks.", "comparing external options", "doctrine:research"],
  },
  {
    name: "external diligence",
    request: ["Verify the vendor's published support policy.", "external evidence", "doctrine:research"],
    nearMiss: ["Inventory package manifests in this unfamiliar checkout.", "first work in a new repo", "skills/coding/onboarding.md"],
  },
  {
    name: "locale catalog audit",
    request: ["Check the Bengali and Yoruba locale catalogs for missing keys.", "locale catalog audit", "doctrine:coding#validation and completion"],
    nearMiss: ["Draft the French version of this partner proposal.", "partner communications", "doctrine:everyday-tasks"],
  },
  {
    name: "comparison plan before measurement",
    request: ["Plan how we will measure these two classifiers and decide which one to recommend.", "numerical analysis", "doctrine:data-analysis"],
    follow: [["[comparison plan]", "skills/data-analysis/SKILL.md#plan-a-comparison-before-measuring"]],
    nearMiss: ["Compare the two vendors' published support policies.", "comparing external options", "doctrine:research"],
  },
  {
    name: "paste-only host handoff",
    request: ["Write the handoff that moves this fix to a chat window that only takes pasted text.", "adapterless host", "skills/coding/writing.md"],
    follow: [["[host handoffs]", "skills/coding/host-handoffs.md"]],
    nearMiss: ["Hand off the changes in my assigned worktree for integration.", "assigned worktree", "doctrine:worktrees#handoff gate and recovery"],
  },
  {
    name: "unfamiliar host fitness",
    request: ["Can this unfamiliar host, which has no adapter and cannot read the project files, run this task?", "adapterless host", "skills/coding/writing.md"],
    follow: [["[host handoffs]", "skills/coding/host-handoffs.md"]],
    nearMiss: ["Hand off the changes in my assigned worktree for integration.", "assigned worktree", "doctrine:worktrees#handoff gate and recovery"],
  },
];

function requireTarget(rows, cue, target, request) {
  const matches = rows.filter(({ key }) => key.includes(cue));
  assert.equal(matches.length, 1, `${request}: ${cue}`);
  const [{ routes }] = matches;
  assert.ok(routes.includes(target), `${request} → ${target}`);
  return routes;
}

function ownerGuide(target, read) {
  const [owner, anchor] = target.split('#');
  const isSkill = owner.startsWith('doctrine:');
  const file = owner.replace(/^doctrine:(.+)$/, 'skills/$1/SKILL.md');
  const text = read(file);
  assert.equal(roleOf(text), 'shared', file);
  if (!anchor) return { file, text };

  const headings = stripCode(text).map((line) => /^#{1,6}\s+(.+?)\s*$/.exec(line)?.[1]).filter(Boolean);
  const heading = headings.find((title) => (isSkill ? title.toLowerCase() : slugify(title)) === anchor);
  assert.ok(heading, `Missing owner section: ${target}`);
  return { file, text: section(text, heading).lines.join('\n') };
}

function followLink(owner, [cue, expected, heading], read) {
  const guide = ownerGuide(owner, read);
  const scope = heading ? section(guide.text, heading)?.lines.join('\n') : guide.text;
  assert.ok(scope, `Missing guide section: ${owner} / ${heading}`);
  const lines = stripCode(scope).filter((line) => line.includes(cue));
  const edge = `${owner}${heading ? ` / ${heading}` : ''} → ${expected}`;
  assert.equal(lines.length, 1, edge);
  assert.ok(routesOf(guide.file, lines[0]).includes(expected), edge);
  return expected;
}

function requestRoutes(rows, [request, cue, target], { companions = [], follow = [], read = readRepo } = {}) {
  const chosen = requireTarget(rows, cue, target, request);
  const additional = companions.flatMap(([key, guide]) => requireTarget(rows, key, guide, request));
  for (const destination of new Set([...chosen, ...additional])) ownerGuide(destination, read);

  const downstream = follow.reduce((steps, link) => [...steps, followLink(steps.at(-1) ?? target, link, read)], []);
  for (const destination of downstream) ownerGuide(destination, read);
  return [...chosen, ...additional, ...downstream];
}

const LEAF_ENTRY = 'workflows/AGENTS.leaf.md';
const ROLE_ENTRIES = { root: 'workflows/AGENTS.root.md', leaf: LEAF_ENTRY };
const leafRows = (routes) => routes.filter(({ file, kind }) => file === LEAF_ENTRY && kind === 'row');

for (const [role, entrance] of Object.entries(ROLE_ENTRIES)) {
  test(`startup routes: ${role} sees the shared index and its conditional owners`, async (t) => {
    const routes = startupRoutes();
    assert.ok(routes.some(({ file, routes: targets }) => file === 'AGENTS.md' && targets.includes(entrance)));
    assert.ok(routes.some(({ file, kind, routes: targets }) =>
      file === entrance && kind === 'prose' && targets.includes(`${LEAF_ENTRY}#leaf-index`)));
    const sharedRows = leafRows(routes);
    for (const { name, request, nearMiss, companions, follow } of REQUESTS) {
      await t.test(name, () => {
        requestRoutes(sharedRows, request, { companions, follow });
        const adjacent = requestRoutes(sharedRows, nearMiss);
        assert.ok(!adjacent.includes(request[2]), nearMiss[0]);
      });
    }
  });
}

for (const { name, request, companions, mutation } of REQUESTS.filter(({ mutation }) => mutation)) {
  test(`startup routes: ${name} requires its companion edge`, () => {
    const [file, mutate] = MUTATIONS[mutation];
    const before = readRepo(file);
    const after = mutate(before);
    assert.notEqual(after, before, mutation);
    const rows = leafRows(startupRoutes((path) => path === file ? after : readRepo(path)));
    const [[cue]] = companions;
    assert.throws(() => requestRoutes(rows, request, { companions }), { message: new RegExp(cue) });
  });
}

// A link elsewhere in the guide is insufficient when the entry names a section.
const LINK_MOVES = [
  ['language review', 0, 'Documentation alignment'],
  ['language review', 1, 'Using a guide'],
  ['component code review', 0, 'Documentation alignment'],
];

for (const [scenario, hop, wrongHeading] of LINK_MOVES) {
  const fixture = REQUESTS.find(({ name }) => name === scenario);
  const { request, follow } = fixture;
  const owner = hop === 0 ? request[2] : follow[hop - 1][1];
  const [cue, target, heading] = follow[hop];
  test(`startup routes: ${scenario} rejects moving the link to ${wrongHeading}`, () => {
    const { file } = ownerGuide(owner, readRepo);
    const before = readRepo(file);
    const [line] = before.split('\n').filter((text) => text.includes(cue));
    assert.ok(line, cue);
    const wrongSection = section(before, wrongHeading);
    assert.ok(wrongSection, wrongHeading);
    const [wrongSectionHeading] = wrongSection.lines;
    const after = before.replace(`${line}\n`, '').replace(wrongSectionHeading, `${wrongSectionHeading}\n${line}`);
    assert.notEqual(after, before);
    assert.ok(routesOf(file, after).includes(target), 'The moved link still resolves in the file');

    const read = (path) => path === file ? after : readRepo(path);
    const edge = `${owner}${heading ? ` / ${heading}` : ''} → ${target}`;
    assert.throws(() => requestRoutes(leafRows(startupRoutes()), request, { follow, read }), (error) =>
      error instanceof assert.AssertionError && error.actual === 0 && error.expected === 1 &&
      error.message.startsWith(edge));
  });
}

test('startup routes: rendering evidence needs a direct link from the user-journeys guide', () => {
  const { request, follow } = REQUESTS.find(({ name }) => name === 'rendering evidence review');
  const { file } = ownerGuide(request[2], readRepo);
  const before = readRepo(file);
  const after = before.replace('[UI design](../coding/ui-design.md)', 'UI design');
  assert.notEqual(after, before);
  assert.ok(routesOf(file, after).includes('skills/browser-verification/SKILL.md'));
  const read = (path) => path === file ? after : readRepo(path);
  assert.throws(() => requestRoutes(leafRows(startupRoutes()), request, { follow, read }), {
    message: 'doctrine:user-journeys → skills/coding/ui-design.md',
  });
});

test('startup routes: a skill section label must name a real heading', () => {
  const { request, follow } = REQUESTS.find(({ name }) => name === 'language review');
  const file = 'skills/coding/SKILL.md';
  const before = readRepo(file);
  const after = before.replace('## Apply these rules', '## Review checklist');
  assert.notEqual(after, before);
  assert.ok(routesOf(file, after).includes('skills/coding/languages/README.md'));
  const read = (path) => path === file ? after : readRepo(path);
  assert.throws(() => requestRoutes(leafRows(startupRoutes()), request, { follow, read }), {
    message: 'Missing owner section: doctrine:coding#apply these rules',
  });
});

// Use the real normative checker without the lane-floor checker, so a digest change cannot mask a lost rule.
const RULE_BASELINE = 'tests/rules-baseline.json';
function leafRuleErrors(leaf) {
  const { rules } = JSON.parse(readRepo(RULE_BASELINE));
  const files = new Map([
    ['AGENTS.md', readRepo('AGENTS.md')],
    [LEAF_ENTRY, leaf],
    [RULE_BASELINE, JSON.stringify({ rules: rules.filter(({ file }) => file === LEAF_ENTRY) })],
  ]);
  const errors = [];
  checkRules({
    root: ROOT,
    has: (file) => files.has(file),
    read: (file) => files.get(file),
    skills: new Map(),
    add: (_level, _file, _line, message) => errors.push(message),
  });
  return errors;
}

for (const clause of [
  "You must report scope or capability gaps to root.",
  " and keep unverified results separate from passes",
  ", a scoped patch if commit is blocked, or a hash or version for non-Git results",
]) {
  test(`leaf rules: cannot lose "${clause.trim()}"`, () => {
    const leaf = readRepo(LEAF_ENTRY);
    assert.deepEqual(leafRuleErrors(leaf), []);
    assert.ok(leaf.includes(clause));
    const [missing, ...extra] = leafRuleErrors(leaf.replace(clause, ''));
    assert.deepEqual(extra, []);
    assert.ok(missing?.includes(clause.trim()), missing);
  });
}

test('startup routes: onboarding loads the baseline only on its conditional entry', () => {
  const target = 'skills/coding/onboarding.md';
  const routes = startupRoutes();
  const onboarding = routes.filter(({ routes }) => routes.some((route) => route.startsWith(target)));
  assert.deepEqual(onboarding.map(({ file, kind, key, routes }) => [file, kind, key, routes]), [
    [LEAF_ENTRY, 'row', "first work in a new repo, package manager identification request, host installed-copy inquiry, component list or inherited convention audit", [target]],
  ]);
  const guide = ownerGuide(target, readRepo);
  assert.match(guide.text, /^- Run the baseline checks\b/m);
});

test('startup routes: no duplicate component owner', () => {
  const rows = leafRows(startupRoutes());
  const duplicate = rows.find(({ key, routes }) => key.includes('web component') &&
    routes.includes('skills/coding/ui-design.md'));
  assert.equal(duplicate, undefined);
});
