// Which of the tests that builders and repairers name a join has shown. This is the only rule for it: the engine
// (workflows/swarm-roadmap.js) holds the same text, because a workflow script cannot import, and a test compares the two.
import { slug } from './state.mjs';

// swarm-train:named:begin
// Two append-only lists go in, and nothing is ever taken out of them. A row says who named which test for which item, and
// `from`, the first report whose head holds it. A report is one reply of a merger. The answer is computed each time.
const plain = (name) => String(name ?? '').trim().toLowerCase();
const sameHead = (x, y) => Boolean(x && y) && (x.startsWith(y) || y.startsWith(x));
/** The rows of one builder or, by 'fix', of a repair; only a repair may put a test in the place of a named one. */
export const namedRows = (by, tests, at, guard) => (Array.isArray(tests) ? tests : []).filter((x) => x?.name?.trim())
  .map(({ name, item, replaces }) => ({ id: `${by}/${name.trim()}`, name: name.trim(), item: item || '', at, guard: Boolean(guard), ...(by === 'fix' && replaces ? { replaces } : {}) }));
export const reportOf = (reply, head, away) => ({ head, compiles: reply.compiles !== false, ran: reply.ran || [], tests: reply.tests || [], away });
/**
 * Every named test with its state: passed, failed, not run, open (no report, or a guard not shown failing), away (only
 * another machine runs its suite) or replaced (its successor passed). The newest head with a word on the test decides, and
 * on one head the worst result; "not run" is no result, so a later reply on the same head may add one.
 */
export const namedStates = (named, reports) => {
  const judge = (id, seen) => {
    const rows = named.filter((x) => x.id === id);
    const from = Math.max(...rows.map((x) => x.from));
    const says = (state, why = '') => ({ ...rows.at(-1), state, why });
    if (named.some((x) => x.replaces === id && x.from >= from && !seen.includes(x.id) && judge(x.id, [...seen, x.id]).state === 'passed')) return says('replaced');
    const later = reports.slice(from).filter((x) => x.compiles);
    const told = later.flatMap((x) => x.tests.filter((y) => y?.id === id).map((y) => ({ ...y, head: x.head, away: (x.away || []).some((name) => plain(name) === plain(y.suite)) })));
    if (!told.length) return says('open', 'did not run in any join');
    const now = told.filter((x) => sameHead(x.head, told.at(-1).head));
    const ran = later.filter((x) => sameHead(x.head, told.at(-1).head)).flatMap((x) => x.ran.map(plain));
    if (now.some((x) => x.result === 'failed')) return says('failed', 'fails');
    if (!now.some((x) => x.result === 'passed' && ran.includes(plain(x.suite)))) return now.some((x) => x.result !== 'passed' && x.away) ? says('away', 'runs on another machine only') : says('not run', 'did not run in the join');
    if (!rows.some((x) => x.guard)) return says('passed');
    if (now.some((x) => x.withoutChange === 'passed')) return says('failed', 'passes also without the change it guards');
    return told.some((x) => x.withoutChange === 'failed') ? says('passed') : says('open', 'was not shown to fail without the change it guards');
  };
  return [...new Set(named.map((x) => x.id))].map((id) => judge(id, [id]));
};
/** What nobody may call finished. */
export const lackingOf = (states) => states.filter((x) => ['open', 'failed', 'not run'].includes(x.state));
export const namedFinding = (x) => ({ id: `test-${slug(x.id)}`, severity: x.state === 'away' ? 'low' : 'medium', where: x.name, scenario: `the named test ${x.name} ${x.why}`, fix: 'register the test with its suite, and make it pass, and fail without its change', test: x.id });
/** A further reply of the same join: nothing an earlier one said is lost, and on the same head its results count on. */
export const addReply = (old, reply, onSameHead) => {
  const both = (key) => [...new Map([...old[key] || [], ...reply[key] || []].map((x) => [JSON.stringify(x), x])).values()];
  const kept = { ...reply, ...Object.fromEntries(['merged', 'calls', 'proven', 'cannot', 'compileFixes', 'findings', 'remoteRead'].filter((key) => old[key] || reply[key]).map((key) => [key, both(key)])), suites: [...new Set([...old.suites || [], ...old.ran || [], ...reply.suites || []])] };
  if (!onSameHead) return kept;
  const ran = both('ran');
  return { ...kept, status: old.status === 'done' ? 'done' : reply.status, compiles: old.status === 'done' && old.compiles === false ? false : reply.compiles, ran, failures: both('failures'), unproven: both('unproven').filter((name) => !ran.some((other) => plain(other) === plain(name))) };
};
// swarm-train:named:end
