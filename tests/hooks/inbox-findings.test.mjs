// scripts/inbox.mjs --findings: the findings of one task's latest round, and the pointer check.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { REPO_ROOT, SCHEMA_FIXTURE, makeTmp, reportWith, rmTmp, validResult } from './helpers.mjs';
import { findingsOf, parseArgs, proseItems, main } from '../../scripts/inbox.mjs';

const SCRIPT = path.join(REPO_ROOT, 'scripts', 'inbox.mjs');

describe('inbox --findings', () => {
  let tmp;
  let env;
  let dir;
  beforeEach(() => {
    tmp = makeTmp('doctrine-findings-');
    env = { CLAUDE_PLUGIN_DATA: path.join(tmp, 'data'), DOCTRINE_RESULT_SCHEMA: SCHEMA_FIXTURE };
    dir = path.join(env.CLAUDE_PLUGIN_DATA, 'inbox', 'sess-1');
    fs.mkdirSync(dir, { recursive: true });
  });
  afterEach(() => rmTmp(tmp));

  const put = (name, content) => fs.writeFileSync(path.join(dir, name), content);
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
  const jsonFindings = (over = {}) => validResult({
    task_id: 'R/1',
    verdicts: [{ goal: 'tests', pass: true, evidence: 'e' }, { goal: 'lint', pass: false, evidence: 'exit 1' }],
    findings: [
      { id: 'F1', severity: 'high', title: 'Null check missing', location: 'scripts/inbox.mjs:12', evidence: 'read', fix: 'guard it' },
      { id: 'F2', severity: 'low', title: 'Typo in usage', location: 'scripts/inbox.mjs:3', evidence: 'read', fix: 'fix it' },
    ],
    ...over,
  });

  test('a JSON-form file lists its findings array in order, then the verdicts not passed', () => {
    put('R_1.r1.md', reportWith(jsonFindings()));
    const r = run('--session', 'sess-1', '--findings', 'R/1');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /R\/1 r1 \(json form, 3 findings\)/);
    const ids = r.stdout.split('\n').filter((l) => /^ {2}\S+ \|/.test(l)).map((l) => l.trim().split(' ')[0]);
    assert.deepEqual(ids, ['F1', 'F2', 'V2']);
    assert.match(r.stdout, /F1 \| high \| Null check missing \| at scripts\/inbox\.mjs:12/);
    assert.match(r.stdout, /V2 \| lint \(false\)/);
  });

  test('a prose-form file (no result block) lists its F, D and R headings and list items once each', () => {
    put('P.r1.md', [
      'Review notes.',
      '## F1: Stale header count',
      'Locator scripts/roadmap.md:40',
      '- D2 decision: keep the old path',
      '**R1** Rename the helper',
      '## F1: repeated in the summary, kept once',
      'Plain sentence that mentions F9 and is not a heading.',
    ].join('\n'));
    const out = run('--session', 'sess-1', '--findings', 'P', '--json');
    assert.equal(out.status, 0, out.stderr);
    const j = JSON.parse(out.stdout);
    assert.equal(j.form, 'prose');
    assert.deepEqual(j.findings.map((f) => f.id), ['F1', 'D2', 'R1']);
    assert.equal(j.findings[0].title, 'Stale header count');
    assert.equal(j.findings[0].locator, 'scripts/roadmap.md:40');
    assert.equal(j.findings[2].title, 'Rename the helper');
  });

  test('both forms give the same ids for the same findings (the JSON and prose files of one task)', () => {
    const fromJson = findingsOf(reportWith(jsonFindings()), env).value.items.map((f) => f.id);
    assert.deepEqual(fromJson, ['F1', 'F2', 'V2']);
    const prose = proseItems(['## F1 Null check missing', '## F2 Typo in usage', '## V2 lint'].join('\n')).map((f) => f.id);
    assert.deepEqual(prose, ['F1', 'F2']);
  });

  test('a result with no findings and only passing verdicts prints none and exits 0', () => {
    put('N.r1.md', reportWith(validResult({ task_id: 'N' })));
    const r = run('--session', 'sess-1', '--findings', 'N');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /N r1 \(json form, 0 findings\)/);
    assert.match(r.stdout, /\n {2}none\n/);
  });

  test('the latest round is the one read', () => {
    put('L.r1.md', reportWith(jsonFindings({ task_id: 'L' })));
    put('L.r2.md', reportWith(validResult({ task_id: 'L' })));
    const r = run('--session', 'sess-1', '--findings', 'L', '--json');
    assert.equal(JSON.parse(r.stdout).round, 2);
    assert.deepEqual(JSON.parse(r.stdout).findings, []);
  });

  test('an unknown task exits 1 with a message', () => {
    const r = run('--session', 'sess-1', '--findings', 'missing');
    assert.equal(r.status, 1);
    assert.match(r.stderr, /no result file for task "missing"/);
  });

  test('a pointer whose counts differ from the file is reported and exits 1', () => {
    const file = path.join(dir, 'R_1.r1.md');
    put('R_1.r1.md', reportWith(jsonFindings()));
    const line = `RESULT R/1 | ready for review | 1/2 pass | ${file} | open: lint (false)`;
    const r = run('--session', 'sess-1', '--findings', 'R/1', '--pointer', line);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /pointer: matches the file/);

    const bad = `RESULT R/1 | ready for review | 3/3 pass | ${file} | open: lint (false)`;
    const wrong = run('--session', 'sess-1', '--findings', 'R/1', '--pointer', bad);
    assert.equal(wrong.status, 1);
    assert.match(wrong.stdout, /pointer: "3\/3 pass" differs from the file's 1\/2/);
  });

  test('a pointer naming another file is reported', () => {
    put('R_1.r1.md', reportWith(jsonFindings()));
    const other = path.join(dir, 'Other.r1.md');
    const line = `RESULT R/1 | ready for review | 1/2 pass | ${other} | open: lint (false)`;
    const r = run('--session', 'sess-1', '--findings', 'R/1', '--pointer', line);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /pointer: the pointer names .* not the latest round/);
  });

  test('usage: --help exits 0, --pointer without --findings exits 2, rollup flags do not mix in', () => {
    assert.equal(run('--help').status, 0);
    assert.match(run('--help').stdout, /--findings <task-id>/);
    const orphan = run('--session', 'sess-1', '--pointer', 'RESULT x | blocked | 0/0 pass | /a.r1.md');
    assert.equal(orphan.status, 2);
    assert.match(orphan.stderr, /--pointer needs --findings/);
    assert.equal(parseArgs(['--session', 'sess-1', '--findings', 'R', '--since'], env).ok, false);
    assert.equal(parseArgs(['--session', 'sess-1', '--findings'], env).ok, false);
  });

  test('main() writes the text report and returns the exit code without a process', () => {
    put('M.r1.md', reportWith(jsonFindings({ task_id: 'M' })));
    let out = '';
    const code = main(['--session', 'sess-1', '--findings', 'M'], env, { write: (s) => { out += s; } }, { write: () => {} });
    assert.equal(code, 0);
    assert.match(out, /M r1 \(json form, 3 findings\)/);
  });

  test('a locator on a prose heading line is captured and the path stays out of the title', () => {
    const [f] = proseItems('## F1: Stale count at scripts/roadmap.md:40');
    assert.equal(f.id, 'F1');
    assert.equal(f.locator, 'scripts/roadmap.md:40');
    assert.equal(f.title, 'Stale count at scripts/roadmap.md:40');
  });

  test('a truncated result block that names the schema is shown as a warning beside the prose findings', () => {
    put('T.r1.md', [
      '## F1: Missing guard',
      '```json',
      '{"schema":"doctrine-result/1","task_id":"T",',
      '```',
    ].join('\n'));
    const out = run('--session', 'sess-1', '--findings', 'T');
    assert.equal(out.status, 0, out.stderr);
    assert.match(out.stdout, /T r1 \(prose form, 1 finding\)/);
    assert.match(out.stdout, /warning: the fenced json block at line \d+ that mentions "doctrine-result\/1" is not valid JSON/);
    const json = JSON.parse(run('--session', 'sess-1', '--findings', 'T', '--json').stdout);
    assert.match(json.warning, /not valid JSON/);
  });

  test('a task ID with a whitespace run finds the file written under its safe name', () => {
    put('A__B_1.r1.md', reportWith(jsonFindings({ task_id: 'A  B/1' })));
    const r = run('--session', 'sess-1', '--findings', 'A  B/1');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /A B\/1 r1 \(json form, 3 findings\)/);
  });

  test('--details needs --findings', () => {
    assert.equal(parseArgs(['--session', 'sess-1', '--details'], env).ok, false);
    assert.equal(parseArgs(['--session', 'sess-1', '--findings', 'R', '--details'], env).ok, true);
  });

  test('without --details the named details file is never opened, even when it cannot be read', () => {
    const missing = path.join(tmp, 'no-such-dir', 'D-details.md');
    put('D.r1.md', reportWith(jsonFindings({ task_id: 'D', details: missing })));
    const r = run('--session', 'sess-1', '--findings', 'D');
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stdout, /details/);
    assert.equal(JSON.parse(run('--session', 'sess-1', '--findings', 'D', '--json').stdout).details, null);
  });

  test('with --details the named file content is printed under the findings', () => {
    const file = path.join(tmp, 'D-details.md');
    fs.writeFileSync(file, 'Log line one\nLog line two\n');
    put('E.r1.md', reportWith(jsonFindings({ task_id: 'E', details: file })));
    const r = run('--session', 'sess-1', '--findings', 'E', '--details');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /details: .*D-details\.md\nLog line one\nLog line two\n?$/);
    const j = JSON.parse(run('--session', 'sess-1', '--findings', 'E', '--details', '--json').stdout);
    assert.equal(j.details.text, 'Log line one\nLog line two\n');
  });

  test('--details with no details field says so, and an unreadable named file exits 1', () => {
    put('F.r1.md', reportWith(jsonFindings({ task_id: 'F' })));
    const none = run('--session', 'sess-1', '--findings', 'F', '--details');
    assert.equal(none.status, 0, none.stderr);
    assert.match(none.stdout, /details: none named in the block/);

    const gone = path.join(tmp, 'absent.md');
    put('G.r1.md', reportWith(jsonFindings({ task_id: 'G', details: gone })));
    const bad = run('--session', 'sess-1', '--findings', 'G', '--details');
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /the details file .* cannot be read/);
  });
});
