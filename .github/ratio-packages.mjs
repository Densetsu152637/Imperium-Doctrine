#!/usr/bin/env node
// Run `ratio check` and `ratio test` over every package in the manifest's [ratio.packages] table.
//   node .github/ratio-packages.mjs <path to the ratio program>
// Fails closed: an empty table, a missing program, a failed command or a package that ran no test is a failure.
// Exit codes: 0 all good, 1 a check or test failed, 2 usage error or unusable manifest.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from '../scripts/hooks/lib/hook-io.mjs';

export const SUPPORT = 'wf_support';

/** The [ratio.packages] table as { name, dir } rows. */
export const packagesOf = (manifest) => {
  const table = manifest.match(/^\[ratio\.packages\][ \t]*\r?\n([^[]*)/m)?.[1];
  if (table === undefined) return { ok: false, error: 'the manifest has no [ratio.packages] table' };
  const lines = table.split(/\r?\n/).filter((line) => line.trim() && !line.trim().startsWith('#'));
  const rows = lines.flatMap((line) => {
    const row = line.match(/^"?([\w-]+)"?[ \t]*=[ \t]*"([^"]+)\/main\.ratio"[ \t]*$/);
    return row ? [{ name: row[1], dir: row[2] }] : [];
  });
  if (rows.length !== lines.length) return { ok: false, error: 'a [ratio.packages] row is not name = "<folder>/main.ratio"' };
  if (!rows.some(({ name }) => name === SUPPORT)) return { ok: false, error: `the table does not list ${SUPPORT}` };
  if (rows.length < 2) return { ok: false, error: 'the table lists no workflow package' };
  return { ok: true, value: rows };
};

const passedTests = (stdout) => {
  try {
    const report = JSON.parse(stdout);
    return report.failed === 0 && Number.isInteger(report.passed) ? report.passed : 0;
  } catch {
    return 0;
  }
};

/** The problems found, one entry per package; `run(args)` returns { status, stdout, stderr }. */
export const checkPackages = (rows, run) => {
  const support = rows.find(({ name }) => name === SUPPORT).dir;
  const output = ({ stdout, stderr }) => `${stdout ?? ''}${stderr ?? ''}`.trim();
  return rows.filter(({ name }) => name !== SUPPORT).flatMap(({ name, dir }) => {
    const check = run(['check', dir, support]);
    if (check.status !== 0) return [`${name}: ratio check failed (status ${check.status})\n${output(check)}`];
    const test = run(['test', '--json', '--with', support, dir]);
    if (test.status !== 0) return [`${name}: ratio test failed (status ${test.status})\n${output(test)}`];
    return passedTests(test.stdout) > 0 ? [] : [`${name}: ratio test reported no passing test\n${output(test)}`];
  });
};

const main = ([program]) => {
  if (!program) {
    process.stderr.write('usage: node .github/ratio-packages.mjs <ratio program>\n');
    return 2;
  }
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const rows = packagesOf(readFileSync(resolve(root, 'imperium-workflow.toml'), 'utf8'));
  if (!rows.ok) {
    process.stderr.write(`${rows.error}\n`);
    return 2;
  }
  const run = (args) => {
    const result = spawnSync(resolve(program), args, { cwd: root, encoding: 'utf8', timeout: 300_000 });
    return result.error ? { status: null, stderr: result.error.message } : result;
  };
  const problems = checkPackages(rows.value, run);
  for (const problem of problems) process.stderr.write(`${problem}\n`);
  if (!problems.length) process.stdout.write(`ratio: ${rows.value.length - 1} packages passed check and test\n`);
  return problems.length ? 1 : 0;
};

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
