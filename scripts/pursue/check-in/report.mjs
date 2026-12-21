import { SOURCE_LABELS } from './records.mjs';
import { loadSnapshot } from './snapshot.mjs';

const SEC = 1000;
const MIN = 60 * SEC;

function ageOf(at, now) {
  return at > now ? 'clock ahead' : Math.floor((now - at) / SEC) + 's old';
}

function formatGoal({ id, verdict, checks }) {
  return [id + ' ' + verdict, ...checks.map((check) => {
    return check.pass === null ? check.id + ' not run' : check.id + ' ' + check.pass + ' at ' + new Date(check.at).toISOString();
  })];
}

function formatPulls({ repo, rows }) {
  return [repo + ' open pulls ' + rows.length, ...rows.map((row) => {
    return '#' + row.number + ' CI ' + row.ci + ' | draft ' + row.draft + ' | mergeability ' + row.mergeable.toLowerCase();
  }), 'Failed-job signature classification unknown'];
}

function formatRunCount({ repo, rows }) {
  return [repo + ' ' + rows];
}

function formatLeaves(rows) {
  return rows.map((row) => row.id + ' ' + row.status + (row.open === null ? '' : ' | open checks ' + row.open));
}

function formatClaude(rows, at) {
  return rows.map((row) => row.id + ' | transcript ' + ageOf(row.at, at) + ' at observation');
}

function formatImperium(rows, at) {
  return rows.map((row) => {
    const lastTurn = row.at === null ? 'unknown' : ageOf(row.at, at) + ' at observation';
    return row.id + ' ' + row.status + ' | last turn ' + lastTurn + ' | pending permissions ' + (row.pendingPermissions ?? 'unknown');
  });
}

const FORMATTERS = {
  goal: formatGoal,
  pulls: formatPulls,
  queued: formatRunCount,
  inProgress: formatRunCount,
  leaves: formatLeaves,
  claude: formatClaude,
  imperium: formatImperium,
  leases: (rows) => rows.map((row) => row.status + ' | ' + row.resources.join(', ')),
  waiters: (rows) => rows.map((resources) => resources.join(', ')),
};

function showSection(key, label, source, now) {
  const heading = label + ' (' + ageOf(source.at, now) + ')';
  if (source.reason) return [heading + ': unknown: ' + source.reason];
  const lines = FORMATTERS[key](source.value, source.at);
  if (!lines.length) return [heading + ': none observed'];
  return [heading, ...lines.map((line) => '  ' + line)];
}

function silentReport({ sources, silentAfterMin }) {
  const elapsed = silentAfterMin * MIN;
  const claude = sources.claude.value ?? [];
  const imperium = (sources.imperium.value ?? []).filter((row) => row.status === 'working');
  const silentClaude = claude.filter((row) => sources.claude.at - row.at >= elapsed);
  const silentImperium = imperium.filter((row) => row.at !== null && sources.imperium.at - row.at >= elapsed);
  const silent = [
    ...silentClaude.map(({ id }) => '  Claude ' + id + ' (transcript candidate)'),
    ...silentImperium.map(({ id }) => '  Imperium ' + id),
  ];
  const partial = sources.claude.reason || sources.imperium.reason || imperium.some((row) => row.at === null);
  const heading = 'Silent workers at observation (' + silentAfterMin + 'm threshold): ';
  if (partial && silent.length === 0) return [heading + 'unknown: incomplete liveness data'];
  return [heading + silent.length + (partial ? ' observed (partial)' : ' observed'), ...silent];
}

/** Render the requested session's saved facts without consulting observation sources. */
export function report(input, now = Date.now()) {
  const loaded = loadSnapshot(input);
  if (!loaded.ok) return { code: 1, out: 'Pursue check-in snapshot: unknown: ' + loaded.error };
  const snapshot = loaded.value;
  const stale = snapshot.at > now || now - snapshot.at > input.maxAgeSec * SEC;
  const title = 'Pursue check-in ' + input.session + ' | snapshot ' + ageOf(snapshot.at, now) + (stale ? ' | stale' : '');
  const observed = Object.entries(SOURCE_LABELS).flatMap(([key, label]) => showSection(key, label, snapshot.sources[key], now));
  return { code: 0, out: [title, ...observed, ...silentReport(snapshot)].join('\n') };
}
