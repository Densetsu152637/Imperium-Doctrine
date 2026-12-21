import { err, ok } from '../result.mjs';
import { coversPath, matchesPlanWrites } from './pool-plan.mjs';
import { allowsAssignment, poolPolicy, releasesCiSlot } from './pool-policy.mjs';
import { assignmentKey } from './pool-shape.mjs';

function validJoin(worker, pull, joins) {
  if (pull?.state !== 'open') return false;
  const role = worker.prRole;
  if (role === 'train-implementer' && !pull.train) return false;
  const repo = pull.id.split('#')[0];
  if (role !== 'critic' && !worker.writes.some((write) => write.repo === repo)) return false;
  return !joins.has(worker.pr + ':' + role);
}

function workerState(facts, plan, ledger) {
  const pulls = new Map(facts.pulls.map((pull) => [pull.id, pull]));
  const joins = new Set();
  const nodes = new Set();
  const writers = new Map();
  const reservations = [...facts.workers, ...facts.pulls].flatMap(({ writes }) => writes);
  const releaseCi = releasesCiSlot(ledger);
  const aliases = new Map([...plan.nodes.values()].flatMap((node) => node.aliases.map((alias) => [alias, node.id])));
  let occupied = 0;
  let activeWriters = 0;

  for (const worker of facts.workers) {
    const pull = pulls.get(worker.pr);
    if (worker.pr !== null) {
      if (!validJoin(worker, pull, joins)) return err('incomplete worker and PR evidence');
      joins.add(worker.pr + ':' + worker.prRole);
    }
    if (worker.node !== null) nodes.add(plan.nodes.has(worker.node) ? worker.node : (aliases.get(worker.node) ?? worker.node));

    const soleCi = pull?.state === 'open' && pull.ci === 'pending' && pull.catchUp === 'clear';
    if (worker.wait === 'ci-only' && !soleCi) return err('incomplete worker and PR evidence');
    if (worker.wait === 'ci-only' && releaseCi) continue;
    if (worker.poolSlot) occupied += 1;
    if (worker.writes.length) activeWriters += 1;
    for (const repo of new Set(worker.writes.map((write) => write.repo))) {
      writers.set(repo, (writers.get(repo) ?? 0) + 1);
    }
  }
  const free = Math.max(0, Math.min(facts.pool.cap - occupied, facts.pool.writerCap - activeWriters));
  return ok({ pulls, nodes, writers, reservations, free });
}

function overlaps(write, other) {
  return write.repo === other.repo && (coversPath(write.path, other.path) || coversPath(other.path, write.path));
}

function hasCapacity(candidate, workers, repoCap) {
  return candidate.writes.every((write) => (workers.writers.get(write.repo) ?? 0) < repoCap &&
    !workers.reservations.some((other) => overlaps(write, other)));
}

function prScope(node, candidate, workers) {
  const refs = node.prs.map((ref) => ref.toLowerCase());
  const rows = refs.map((ref) => workers.pulls.get(ref));
  if (rows.some((pull) => pull === undefined)) return 'scope';
  const open = rows.filter(({ state }) => state === 'open').map(({ id }) => id);
  if (candidate.pr !== null && !refs.includes(candidate.pr)) return 'scope';
  if (candidate.pr !== null && !open.includes(candidate.pr)) return 'scope';
  if (open.length) return 'pr-worker';
  return null;
}

function dispatchPolicy(candidate, node, context) {
  const { ledger, questions, plan, workers, facts, eligible } = context;
  if ([node.id, ...node.aliases].some((id) => questions.has(id))) return 'question';
  const policy = poolPolicy(ledger, { ...candidate, security: node.security });
  if (!policy.ok || policy.value.get('pool.keepAtCap') !== true) return 'policy';
  const rules = policy.value;

  if (candidate.class === 'feature') {
    const review = rules.get('pool.featuresAfter');
    const catchUp = rules.get('pool.prsBeforeFeatures');
    if (review === undefined || catchUp === undefined) return 'policy';
    if (plan.nodes.get(review)?.status !== 'done') return 'review';
    if (catchUp && [...workers.pulls.values()].some((pull) => pull.catchUp === 'needed')) return 'catch-up';
  }
  return allowsAssignment(eligible.get(assignmentKey(candidate)), facts.pool, rules) ? null : 'eligibility';
}

function classify(candidate, node, context) {
  const { workers, aliases } = context;
  if (!matchesPlanWrites(node, candidate, aliases)) return 'scope';
  if (workers.nodes.has(node.id)) return 'node-worker';
  return prScope(node, candidate, workers) ?? dispatchPolicy(candidate, node, context);
}

function reserve(workers, candidate) {
  const writers = new Map(workers.writers);
  for (const repo of new Set(candidate.writes.map((write) => write.repo))) {
    writers.set(repo, (writers.get(repo) ?? 0) + 1);
  }
  return { ...workers, writers, reservations: [...workers.reservations, ...candidate.writes] };
}

function candidateDecisions(context) {
  const { facts, plan } = context;
  const decisions = { cleared: [], proposals: [], reuse: [] };
  for (const candidate of facts.plan.candidates) {
    if (!plan.ready.has(candidate.node)) continue;
    const node = plan.nodes.get(candidate.node);
    if (!['pr', 'task'].includes(node.kind)) continue;
    const reason = classify(candidate, node, context);
    if (reason === 'node-worker' || reason === 'pr-worker') {
      decisions.reuse.push({ node: candidate.node, reason });
    } else if (reason) {
      decisions.proposals.push({ candidate, reason });
    } else {
      decisions.cleared.push({ candidate, assignment: context.eligible.get(assignmentKey(candidate)) });
    }
  }
  return decisions;
}

function chooseOffers(decisions, initialWorkers, repoCap) {
  const offers = [];
  const usedSlots = new Set();
  let workers = initialWorkers;
  for (const { candidate, assignment, reason } of [...decisions.cleared, ...decisions.proposals]) {
    if (offers.length >= workers.free) break;
    if (!hasCapacity(candidate, workers, repoCap)) continue;
    if (assignment && usedSlots.has(assignment.slot)) continue;
    if (assignment) usedSlots.add(assignment.slot);
    workers = reserve(workers, candidate);
    offers.push(reason
      ? { kind: 'propose', node: candidate.node, reason }
      : { kind: 'dispatch', node: candidate.node, profile: candidate.profile, model: candidate.model });
  }
  return offers;
}

/** Evaluate already-observed facts. No repository, host or decision state is changed. */
export function evaluatePool(facts, plan, { ledger, questions, repoCap }) {
  const observed = workerState(facts, plan, ledger);
  if (!observed.ok) return observed;
  const workers = observed.value;
  const aliases = new Map(facts.plan.repos.map(({ name, repo }) => [name.toLowerCase(), repo]));
  const eligible = new Map(facts.pool.eligible.map((fact) => [assignmentKey(fact), fact]));
  const decisions = candidateDecisions({ ledger, questions, plan, workers, facts, eligible, aliases });
  const offers = chooseOffers(decisions, workers, repoCap);
  return ok({ revision: facts.plan.revision, host: facts.pool.host, free: workers.free, offers, reuse: decisions.reuse });
}
