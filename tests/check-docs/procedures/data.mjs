import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

  const prose = leaf.split('\n').find((line) => line.startsWith('| Docs, specs, reports;'));
  assert.match(prose, /\(writing; onboarding\)/);
  assert.doesNotMatch(prose, /sql\.md|Apply these rules/);
});

test('PostgreSQL containment needs matching operator support and selective plan evidence', () => {
  const guide = section('PostgreSQL access paths');
  assert.match(guide, /\| .@>. on .jsonb.[^\n]*GIN[^\n]*jsonb_path_ops/);
  assert.match(guide, /\| .\?. on .jsonb.[^\n]*GIN[^\n]*jsonb_ops/);
  assert.match(guide, /actual rows per loop[^\n]*estimated rows/);
  assert.match(guide, /40 of 2 million[^\n]*candidate[^\n]*common value[^\n]*without the index/);
});

test('PostgreSQL requires tenant and isolation evidence before accepting a faster plan', () => {
  const guide = section('PostgreSQL policies and time budgets');
  assert.match(guide, /USING[^\n]*WITH CHECK/);
  assert.match(guide, /same-tenant[^\n]*cross-tenant[^\n]*blocked/);
  assert.match(guide, /owner bypass[^\n]*BYPASSRLS/);
  assert.match(guide, /60 connections[^\n]*80[^\n]*exceeds/);
  assert.match(guide, /100 ms pool acquisition limit and 400 ms statement timeout can fit an 800 ms request/);
  assert.match(guide, /300 ms lock timeout inside that statement leaves at most 100 ms/);
  assert.match(guide, /unsafe isolation[^\n]*hold/);
});

test('ClickHouse orders the event table for the workload and checks late-event aggregates', () => {
  const guide = section('ClickHouse storage and query evidence');
  assert.match(guide, /MergeTree[^\n]*AggregatingMergeTree/);
  assert.match(guide, /ORDER BY \(tenant_id, event_time\)/);
  assert.match(guide, /rows per insert[^\n]*part creation[^\n]*merge backlog/);
  assert.match(guide, /read_rows[^\n]*read_bytes/);
  assert.match(guide, /late arrivals[^\n]*raw aggregation[^\n]*freshness/);
  assert.match(guide, /partial totals[^\n]*hold/);
});

test('MySQL binds an online index review to InnoDB version, lock evidence and replica freshness', () => {
  const guide = section('MySQL index and online DDL evidence');
  assert.match(guide, /exact MySQL version[^\n]*InnoDB/);
  assert.match(guide, /ALGORITHM=INPLACE[^\n]*LOCK=NONE[^\n]*secondary index/);
  assert.match(guide, /metadata locks[^\n]*long transactions/);
  assert.match(guide, /replication lag[^\n]*freshness[^\n]*storage headroom/);
  assert.match(guide, /wrong version[^\n]*stale[^\n]*hold/);
  assert.match(guide, /\[migration procedure\]\(\.\.\/\.\.\/operations\/migrations\.md\)/);
});
