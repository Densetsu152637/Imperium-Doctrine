import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { test } from 'node:test';

const repo = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, repo), 'utf8').replaceAll('\r\n', '\n');
const sql = read('skills/coding/languages/sql.md');

function section(heading) {
  const title = '### ' + heading + '\n';
  const start = sql.indexOf(title);
  assert.notEqual(start, -1, 'Missing SQL guide section ' + heading);
  return sql.slice(start + title.length).split(/^#{2,3} /m, 1)[0];
}

const proseTrigger = /^\| Docs, specs, reports[;,][^\n]*$/m;

function checkProseRoute(leaf) {
  const prose = leaf.match(proseTrigger);
  assert.ok(prose, 'Missing documentation trigger');
  const load = prose[0].split('|')[2].trim();
  assert.doesNotMatch(load, /sql\.md|Apply these rules/i, 'Prose route must exclude SQL and coding standards');

  const direct = load.match(/^\[writing\]\(([^)\s]+)\)$/);
  const guide = direct
    ? posix.join('workflows', direct[1])
    : legacyWritingGuide(load);

  assert.equal(guide, 'skills/coding/writing.md', 'Documentation must reach the writing guide');
  checkWritingScope(read(guide));
}

function checkWritingScope(guide) {
  const trigger = guide.match(/^# Writing\n\nRole: shared\. Lane: core\. Load when: ([^\n]+)\n/);
  assert.ok(trigger, 'Expected the Writing title and shared core trigger');
  const legacy = /^the deliverable is documentation, a specification or a report rather than code\.$/;
  const expanded = /^writing or reviewing documentation, specifications, module maps, generated references, source attribution, or reports(?:, including standalone read-only documentation audits, requested prompt drafts and how-to handoffs)?\.$/;
  assert.ok(legacy.test(trigger[1]) || expanded.test(trigger[1]),
    'Affirmative writing scope must include documentation, specifications and reports');
}

function legacyWritingGuide(load) {
  assert.match(load, /^`doctrine:coding` \(writing; onboarding\)$/);
  const route = read('skills/coding/SKILL.md').match(/^- Load \[writing\]\(([^)\s]+)\) when the deliverable is documentation/m);
  assert.ok(route, 'Missing coding skill link for writing');
  return posix.join('skills/coding', route[1]);
}

test('root and leaf route SQL code review to the SQL guide and prose editing to writing', () => {
  const root = read('workflows/AGENTS.root.md');
  const leaf = read('workflows/AGENTS.leaf.md');
  const coding = read('skills/coding/SKILL.md');
  const languages = read('skills/coding/languages/README.md');

  assert.match(root, /Shared owners: every entry in the \[leaf index\]\(AGENTS\.leaf\.md#leaf-index\)/);
  assert.match(leaf, /\| Changing or reviewing code[^\n]*\| .doctrine:coding. \(Apply these rules\) \|/);
  assert.match(coding, /\[language guide\]\(languages\/README\.md\)[^\n]*reviewing such code/);
  assert.match(languages, /\| SQL \(all dialects\) \| \[sql\.md\]\(sql\.md\) \|/);
  assert.match(sql, /Load when:[^\n]*query plans[^\n]*indexes[^\n]*storage design/);

  checkProseRoute(leaf);
});

test('prose route rejects a missing trigger or an incorrect writing guide', () => {
  const leaf = read('workflows/AGENTS.leaf.md');
  assert.throws(() => checkProseRoute(leaf.replace(proseTrigger, '')), /Missing documentation trigger/);
  const wrong = '| Docs, specs, reports, doc review | [writing](../skills/coding/onboarding.md) |';
  assert.throws(() => checkProseRoute(leaf.replace(proseTrigger, wrong)), /Documentation must reach the writing guide/);
});

test('prose route rejects SQL and coding standards triggers', () => {
  const leaf = read('workflows/AGENTS.leaf.md');
  const sqlRoute = '| Docs, specs, reports, doc review | [SQL](../skills/coding/languages/sql.md) |';
  const standardsRoute = '| Docs, specs, reports, doc review | `doctrine:coding` (Apply these rules) |';
  assert.throws(() => checkProseRoute(leaf.replace(proseTrigger, sqlRoute)), /Prose route must exclude SQL/);
  assert.throws(() => checkProseRoute(leaf.replace(proseTrigger, standardsRoute)), /Prose route must exclude SQL/);
});

test('a writing guide title and prose body do not establish its load intent', () => {
  const guide = '# Writing\n\nRole: shared. Lane: core. Load when: reviewing SQL queries.\n\nDocumentation, specifications and reports.\n';
  assert.throws(() => checkWritingScope(guide), /Affirmative writing scope/);
});

test('writing scope rejects an incorrect guide title', () => {
  const guide = read('skills/coding/writing.md').replace(/^# Writing\n/, '# SQL\n');
  assert.throws(() => checkWritingScope(guide), /Writing title and shared core trigger/);
});

test('writing scope rejects documentation topics named only as exclusions', () => {
  const guide = '# Writing\n\nRole: shared. Lane: core. Load when: reviewing SQL queries, excluding documentation, specifications and reports.\n';
  assert.throws(() => checkWritingScope(guide), /Affirmative writing scope/);
});

test('PostgreSQL containment needs matching operator support and selective plan evidence', () => {
  const guide = section('PostgreSQL access paths');
  assert.match(guide, /\| .@>. on .jsonb.[^\n]*GIN[^\n]*jsonb_path_ops/);
  assert.match(guide, /\| .\?. on .jsonb.[^\n]*GIN[^\n]*jsonb_ops/);
  assert.match(guide, /actual rows per loop[^\n]*estimated rows/);
  assert.match(guide, /PostgreSQL 16\.4[^\n]*2 million events[^\n]*payload @> \$1/);
  assert.match(guide, /rare bind[^\n]*"kind":"refund"[^\n]*common bind[^\n]*"kind":"view"/);
  assert.match(guide, /\| Rare, baseline \| Seq Scan \| 60 \| 40 \| 20,000 \|/);
  assert.match(guide, /\| Rare, candidate \| Bitmap Heap Scan over GIN \| 60 \| 40 \| 160 \|/);
  assert.match(guide, /Keep the index candidate for the rare bind[^\n]*shared blocks fall from 20,000 to 160/);
  assert.match(guide, /\| Common, baseline \| Seq Scan \| 80,000 \| 640,000 \| 20,000 \|/);
  assert.match(guide, /\| Common, candidate \| Seq Scan \| 80,000 \| 640,000 \| 20,000 \|/);
  assert.match(guide, /Hold the recommendation for the common bind[^\n]*scans the same blocks[^\n]*underestimates matches eightfold/);
});

test('PostgreSQL requires tenant and isolation evidence before accepting a faster plan', () => {
  const guide = section('PostgreSQL policies and time budgets');
  assert.match(guide, /USING[^\n]*WITH CHECK/);
  assert.match(guide, /same-tenant[^\n]*cross-tenant[^\n]*blocked/);
  assert.match(guide, /owner bypass[^\n]*BYPASSRLS/);
  assert.match(guide, /60 connections[^\n]*80[^\n]*exceeds/);
  assert.match(guide, /100 ms pool acquisition limit and 400 ms statement timeout can fit an 800 ms request/);
  assert.match(guide, /300 ms lock timeout[^\n]*290 ms waiting[^\n]*20 ms on other work[^\n]*90 ms remain/);
  assert.match(guide, /unsafe isolation[^\n]*hold/);
});

test('ClickHouse orders the event table for the workload and checks late-event aggregates', () => {
  const guide = section('ClickHouse storage and query evidence');
  assert.match(guide, /MergeTree[^\n]*AggregatingMergeTree/);
  assert.match(guide, /ORDER BY \(tenant_id, event_time\)/);
  assert.match(guide, /rows per insert[^\n]*part creation[^\n]*merge backlog/);
  assert.match(guide, /read_rows[^\n]*read_bytes/);
  assert.match(guide, /late arrivals[^\n]*raw aggregation[^\n]*freshness/);
  assert.match(guide, /one tenant over one day[^\n]*96 to 12[^\n]*786,432 to 98,304 rows/);
  assert.match(guide, /12,480 events[^\n]*two-minute freshness lag[^\n]*five-minute target[^\n]*keep the rollup candidate/);
  assert.match(guide, /12,470 events[^\n]*seven minutes behind[^\n]*hold/);
});

test('MySQL binds an online index review to InnoDB version, lock evidence and replica freshness', () => {
  const guide = section('MySQL index and online DDL evidence');
  assert.match(guide, /exact MySQL version[^\n]*InnoDB/);
  assert.match(guide, /ALGORITHM=INPLACE[^\n]*LOCK=NONE[^\n]*secondary index/);
  assert.match(guide, /metadata locks[^\n]*long transactions/);
  assert.match(guide, /replication lag[^\n]*freshness[^\n]*storage headroom/);
  assert.match(guide, /wrong version[^\n]*stale[^\n]*hold/);
  assert.match(guide, /MySQL 8\.0\.36[^\n]*InnoDB[^\n]*shop_id, created_at/);
  assert.match(guide, /50 ms[^\n]*250 ms[^\n]*2 s[^\n]*5 s[^\n]*28 GiB[^\n]*8 GiB[^\n]*advance to migration planning/);
  assert.match(guide, /9 s replication lag[^\n]*hold/);
  assert.match(guide, /\[persistence planning\]\(\.\.\/\.\.\/architecture\/SKILL\.md#contracts-and-persistence\)/);
  assert.match(guide, /project's authorized database migration process/);
  assert.match(guide, /Engine evidence for DDL[^\n]*where available/);

  const architecture = read('skills/architecture/SKILL.md');
  assert.match(architecture, /^## Contracts and persistence\n\nApply when[^\n]*persisted data\./m);
});
