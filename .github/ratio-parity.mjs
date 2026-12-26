#!/usr/bin/env node
// Keep a Ratio package and the workflow script it mirrors on the same inputs:
//   - orchestrations/<name>/prompts.json holds the prompt texts once. They are written into the script and the
//     package between `doctrine:prompts` markers, because a workflow script cannot read a file.
//   - orchestrations/<name>/fixtures/parity.json holds the script fixture, golden dispatches and expected outcomes.
//     Strict tapes also expose the exact reply schema hash from the compiler type used by each adapter.
//   node .github/ratio-parity.mjs           check that the generated text is current (exit 1 if not)
//   node .github/ratio-parity.mjs --write   regenerate it
//   node .github/ratio-parity.mjs --verify <ratio program>   compare the calls each package makes under `ratio test`
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from '../scripts/hooks/lib/hook-io.mjs';
import { fixtureReplies, runWorkflow } from '../scripts/orchestrations/runtime.mjs';
import { REPLY_FORMAT, assertStrictBindings, strictScript } from './ratio-strict.mjs';
import { formatGolden } from '../scripts/orchestrations/trace.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The packages whose `ratio test` compares with the script's golden trace and result. */
export const PARITY = ['innovate', 'triage-ci', 'migrate', 'research', 'swarm-review', 'swarm-roadmap', 'review-changes', 'implement-node'];

const BEGIN = '// doctrine:prompts:begin';
const END = '// doctrine:prompts:end';
const PARAMETER = /\{([a-z]+)\}/g;
const parametersOf = (template) => [...new Set([...template.matchAll(PARAMETER)].map((match) => match[1]))];

const scriptText = (template) => '`' + template.split(PARAMETER)
  .map((part, i) => (i % 2 ? '${v.' + part + '}' : JSON.stringify(part).slice(1, -1).replace(/\\"/g, '"').replace(/`/g, '\\`').replace(/\$\{/g, '\\${')))
  .join('') + '`';

const ratioText = (template) => '"' + template.split(PARAMETER)
  .map((part, i) => (i % 2 ? `{${part}}` : JSON.stringify(part).slice(1, -1).replace(/[{}]/g, '\\$&')))
  .join('') + '"';

export const scriptBlock = (prompts) => [
  'const PROMPTS = {',
  ...Object.entries(prompts).map(([key, template]) => `  ${key}: (v) => ${scriptText(template)},`),
  '}',
].join('\n');

export const ratioBlock = (prompts) => Object.entries(prompts).map(([key, template]) => {
  const parameters = parametersOf(template).map((name) => `${name}: Untrusted<Str>`).join(', ');
  return `fn ${key}_prompt(${parameters}) -> Untrusted<Str> {\n  ${ratioText(template)}\n}`;
}).join('\n\n');

/** `text` with the lines between the markers replaced by `block`, or null when the markers are missing. */
export const withBlock = (text, block) => {
  const start = text.indexOf(`${BEGIN}\n`);
  const end = text.indexOf(END);
  return start < 0 || end < start ? null : `${text.slice(0, start + BEGIN.length + 1)}${block}\n${text.slice(end)}`;
};

const read = (path) => readFileSync(join(root, path), 'utf8').replace(/\r\n/g, '\n');
const json = (path) => JSON.parse(read(path));

// The Ratio tier that stands for each model the script asks for.
const ROLE = { haiku: 'basic', sonnet: 'standard', opus: 'frontier' };
const identity = (event, model) => [event.phase, event.label, event.profile, event.isolation ?? '-', ROLE[model], event.promptHash].join('|');
const childIdentity = (event) => ['child', event.phase, event.label, event.promptHash, ...(event.schema ? [event.schema] : [])].join('|');

/** Extra fixtures for paths not reached by a contract's main fixture. */
const SCENARIOS = {
  'triage-ci': ['checks'],
  'review-changes': ['validation', 'validation-hold'],
};

const extraStrict = (name) => name === 'research' ? ['strict-blind'] : [];

const validationArgs = (args, scenario) => {
  const request = args.validationPush;
  const uncleared = { ...request, preliminary: undefined };
  const [hosted, lint] = request.checks;
  const argsWith = (validationPush) => ({ ...args, validationPush });
  if (scenario === 'validation') {
    return {
      1: argsWith(uncleared),
      2: args,
      3: {
        ...args, currentHead: args.head,
        validationPush: {
          ...request, live: { ...request.live, head: args.head },
          checks: [{ ...hosted, status: 'passed', evidence: 'Same-head hosted result' }, lint],
        },
      },
    };
  }
  return {
    1: argsWith({ ...request, checks: [{ ...hosted, head: args.base }, lint] }),
    2: argsWith({ ...request, checks: [hosted] }),
    3: argsWith({ ...request, checks: [{ ...hosted, evidence: '' }, lint] }),
  };
};

// Promise.race starts children outside an explicit script barrier. The launch groups here come from the observed
// overlap with earlier unsettled children. A staggered partial overlap cannot be represented as settled branches.
const childPaths = async (run) => {
  const paths = new WeakMap();
  let group = 0;
  let branch = 0;
  let earliestEnd = -1;
  let latestEnd = -1;
  for (const event of run.trace) {
    if (!run.childEvents.has(event) || run.branchPaths.has(event)) continue;
    const { start, end } = run.childSpans.get(event);
    if (start > latestEnd) {
      group += 1;
      branch = 0;
      earliestEnd = latestEnd = end;
    } else {
      if (start > earliestEnd) throw new Error('child effects overlap after an earlier sibling settled');
      earliestEnd = Math.min(earliestEnd, end);
      latestEnd = Math.max(latestEnd, end);
    }
    paths.set(event, [[`child-${group}`, branch++]]);
  }
  return paths;
};

const scenarioFiles = async (name, source, scenario) => {
  const strict = scenario === 'strict' || scenario?.startsWith('strict-');
  const variant = strict ? scenario.slice('strict-'.length) || null : scenario;
  const validationScenario = name === 'review-changes' && variant !== null;
  const prefix = validationScenario ? 'validation.' : variant && variant !== 'blind' ? `${variant}.` : '';
  const fixture = json(`orchestrations/${name}/${prefix}fixture.json`);
  const args = strict ? { ...fixture.args, replyFormat: REPLY_FORMAT } : fixture.args;
  if (variant === 'blind') args.blindCritic = true;
  const tierArgs = validationScenario ? validationArgs(args, variant) : {};
  const goldenPath = `orchestrations/${name}/${scenario ? `${scenario}.golden.json` : 'trace.golden.json'}`;
  const contract = json(`orchestrations/${name}/contract.json`);
  const traces = {};
  const tiers = {};
  const script = [];
  for (const tier of contract.tiers) {
    const models = new WeakMap();
    const run = await runWorkflow({
      source, args: { ...(tierArgs[tier] ?? args), tier }, tier, fixture,
      observe: (options, event) => models.set(event, options.model),
    });
    if (run.error) throw new Error(`${name} tier ${tier}: ${run.error}`);
    if (run.missing.length) throw new Error(`${name} tier ${tier}: missing ${run.missing.join(', ')}`);
    if (validationScenario && run.trace.length) throw new Error(`${name} ${scenario} tier ${tier} must only route the existing owner`);
    traces[tier] = run.trace;
    // The extra golden is written from this run; the contract's golden is read, never written.
    const observed = formatGolden({ [tier]: run.trace });
    if (!scenario && observed !== formatGolden({ [tier]: json(goldenPath)[tier] })) {
      throw new Error(`${name} tier ${tier}: script trace disagrees with ${goldenPath}`);
    }
    const childBranches = await childPaths(run);
    const calls = run.trace.map((event) => {
      const path = run.branchPaths.get(event) ?? childBranches.get(event) ?? [];
      const [barrier, branch] = path[0] ?? [null, null];
      const id = run.childEvents.has(event)
        ? childIdentity(event) : identity(event, models.get(event)) + (strict ? '|' + event.schema : '');
      return { id, label: event.label, barrier, branch, ...(path.length > 1 ? { path } : {}) };
    });
    tiers[tier] = { calls, result: run.result };
    const marker = scenario ? `${scenario}:${tier}` : tier;
    script.push({ when: { path: `tier:${tier}` }, ok: true, text: `PARITY-TIER:${marker}` });
    for (const call of calls) {
      script.push({ when: { path: `label:${call.label}` }, ok: true, text: 'seen' });
      script.push({ when: { path: `call:${call.id}` }, ok: true, text: `PARITY:${call.id}` });
    }
  }
  const data = {
    args, agents: fixtureReplies(fixture, args),
    ...(fixture.workflowReplies ? { workflowReplies: fixture.workflowReplies } : {}),
    ...(validationScenario ? { tierArgs } : {}),
    script, tiers,
  };
  const files = [{ path: `orchestrations/${name}/fixtures/${scenario ?? 'parity'}.json`, text: `${JSON.stringify(data, null, 1)}\n` }];
  if (strict || (scenario && !validationScenario)) files.unshift({ path: goldenPath, text: formatGolden(traces) });
  return files;
};

/** Every generated file as { path, text }. */
export const generated = async () => {
  const files = [];
  for (const name of PARITY) {
    const workflowPath = `workflows/${name}.js`;
    let script = read(workflowPath);
    const schemas = `orchestrations/${name}/golden/strict-reply-schemas.txt`;
    const compiled = json(schemas);
    assertStrictBindings(name, read(`orchestrations/${name}/main.ratio`), compiled);
    script = strictScript(script, compiled);
    if (existsSync(join(root, `orchestrations/${name}/prompts.json`))) {
      const prompts = json(`orchestrations/${name}/prompts.json`);
      for (const [path, block] of [[`workflows/${name}.js`, scriptBlock(prompts)], [`orchestrations/${name}/main.ratio`, ratioBlock(prompts)]]) {
        const text = withBlock(path === workflowPath ? script : read(path), block);
        if (text === null) throw new Error(`${path}: missing ${BEGIN} / ${END}`);
        if (path.endsWith('.js')) script = text;
        files.push({ path, text });
      }
    }
    if (!files.some(({ path }) => path === workflowPath)) files.push({ path: workflowPath, text: script });
    const variants = SCENARIOS[name] ?? [];
    const scenarios = [null, ...variants, 'strict', ...variants.map((variant) => 'strict-' + variant), ...extraStrict(name)];
    for (const scenario of scenarios) files.push(...await scenarioFiles(name, script, scenario));
  }
  return files;
};

/** The generated files that differ from what is on disk. */
export const stale = async () => (await generated()).filter(({ path, text }) => !existsSync(join(root, path)) || read(path) !== text);

// What the testing host wrote down. `ratio test --keep-tapes` records every effect with the branch it ran in, so the
// fake adapter's tool calls are a record of the dispatches that the package under test does not keep itself.

/** The calls in a tape, per tier, in the order made. A call the script did not make has the id `unexpected`. */
export const dispatches = (tape, scenario = 'parity') => {
  const tiers = {};
  let tier = null;
  for (const line of tape.split('\n').filter(Boolean)) {
    const entry = JSON.parse(line);
    if (typeof entry.e !== 'string') continue;
    const text = entry.v?.[0] === 's' ? entry.v[1] : '';
    const marker = text.match(/^PARITY-TIER:(?:(?<scenario>[\w-]+):)?(?<tier>\d+)$/);
    if (marker) {
      tier = (marker.groups.scenario ?? 'parity') === scenario ? marker.groups.tier : null;
      if (tier !== null) {
        if (tiers[tier]) tiers[tier].push({ id: 'duplicate tier marker', barrier: null, branch: null });
        else tiers[tier] = [];
      }
      continue;
    }
    const sent = text.startsWith('PARITY:');
    const refused = line.includes('no scripted result for `read_file`');
    if (tier === null || (!sent && !refused)) continue;
    const path = [...entry.e.matchAll(/(c\d+#\d+)\.b(\d+)(?=\/)/g)].map(([, barrier, branch]) => [barrier, branch]);
    const [barrier, branch] = path[0] ?? [null, null];
    tiers[tier].push({ id: sent ? text.slice('PARITY:'.length) : 'unexpected', barrier, branch, ...(path.length > 1 ? { path } : {}) });
  }
  return tiers;
};

const appendCall = (sequence, id, path) => {
  if (!path.length) {
    sequence.push(id);
    return;
  }
  const [[barrier, branch], ...nested] = path;
  const previous = sequence.at(-1);
  const step = previous?.barrier === barrier ? previous : { barrier, branches: new Map() };
  if (step !== previous) sequence.push(step);
  if (!step.branches.has(branch)) step.branches.set(branch, []);
  appendCall(step.branches.get(branch), id, nested);
};

const canonicalSteps = (sequence) => sequence.map((step) => (
  typeof step === 'string' ? step : [...step.branches.values()].map(canonicalSteps)
    .toSorted((left, right) => {
      const first = JSON.stringify(left);
      const second = JSON.stringify(right);
      return first < second ? -1 : first > second ? 1 : 0;
    })
));

/** Calls in serial order within each branch, with unordered branches at every concurrency barrier. */
export const steps = (calls) => {
  const sequence = [];
  for (const { id, barrier, branch, path } of calls) {
    appendCall(sequence, id, path ?? (barrier === null ? [] : [[barrier, branch]]));
  }
  return canonicalSteps(sequence);
};

/** The first difference between the script's calls and the recorded ones, or null. */
export const difference = (expected, recorded) => {
  const [ours, theirs] = [steps(recorded), steps(expected)];
  for (let i = 0; i < Math.max(ours.length, theirs.length); i += 1) {
    if (JSON.stringify(ours[i]) !== JSON.stringify(theirs[i])) {
      return `step ${i + 1}: the script sends ${JSON.stringify(theirs[i]) ?? 'nothing'}, the package sent ${JSON.stringify(ours[i]) ?? 'nothing'}`;
    }
  }
  return null;
};

const compareFixture = (dir, name, scenario, texts) => {
  const data = JSON.parse(readFileSync(join(dir, 'fixtures', `${scenario}.json`), 'utf8'));
  const recordings = texts.map((tape) => dispatches(tape, scenario));
  return Object.entries(data.tiers).flatMap(([tier, { calls }]) => {
    const matches = recordings.flatMap((recorded) => recorded[tier] === undefined ? [] : [recorded[tier]]);
    const found = matches.length === 1 ? difference(calls, matches[0])
      : `expected one marked tape, found ${matches.length}`;
    return found ? [`${name} ${scenario} tier ${tier}: ${found}`] : [];
  });
};

const runRatio = (ratio, args) => spawnSync(ratio, args, { cwd: root, encoding: 'utf8', timeout: 300_000 });
const commandOutput = (run) => run.error?.message ?? `${run.stdout ?? ''}${run.stderr ?? ''}`;

/** Run a package's tests and compare each marked scenario and tier. A filter isolates intended counter-proofs. */
export const verifyPackage = (ratio, dir, name, withs, filter) => {
  const tapes = mkdtempSync(join(tmpdir(), 'tapes-'));
  try {
    const args = ['test', dir, '--keep-tapes', tapes, ...withs.flatMap((path) => ['--with', path])];
    if (filter) args.push('--filter', filter);
    const run = runRatio(ratio, args);
    const problems = run.status === 0 ? [] : [`${name}: ratio test failed\n${commandOutput(run)}`];
    const texts = readdirSync(tapes).filter((file) => file.endsWith('.jsonl')).map((file) => readFileSync(join(tapes, file), 'utf8'));
    const variants = SCENARIOS[name] ?? [];
    const scenarios = ['parity', ...variants, 'strict', ...variants.map((variant) => 'strict-' + variant), ...extraStrict(name)];
    const differences = scenarios.flatMap((scenario) => compareFixture(dir, name, scenario, texts));
    return { problems: [...problems, ...differences], tapes: texts };
  } finally {
    rmSync(tapes, { recursive: true, force: true });
  }
};

/** Changes to the `innovate` package that the comparison must reject, each as [old text, new text]. */
export const MUTANTS = {
  'lenses run one after another': ['list.map(workflow.parallel(branches), |branch| host.settled(branch))', 'list.map(requests, |request| adapter.ideate(request.options, request.brief))'],
  'the judge is called twice': ['{ adapter.judge(asked.options, asked.brief) }', '{\n    let _ = adapter.judge(asked.options, asked.brief)\n    adapter.judge(asked.options, asked.brief)\n  }'],
  'the judge gets another model role': ['label: "judge", profile: "critic", tier: standard', 'label: "judge", profile: "critic", tier: basic'],
  'one word of a prompt changes': ['cheapest test', 'cheapest check'],
  'one agent is dropped': ['list.map(requests, |request| ||', 'list.map(list.drop(requests, 1), |request| ||'],
};

const COUNTER_PROOFS = {
  migrate: {
    filter: 'strict migration tiers',
    changes: {
      'one optional reply field is added': [
        'type Inventory = { sets: [[Str]], report: Str }',
        'type Inventory = { sets: [[Str]], report: Str, schemaAuditMarker?: Str }',
      ],
    },
  },
  innovate: {
    filter: 'every tier makes the script',
    changes: MUTANTS,
  },
  'swarm-review': {
    filter: 'all swarm review tiers',
    changes: {
      'nested review and audit run serially': [
        'list.map(workflow.parallel(tasks), |reply| host.settled(reply))',
        'list.map(tasks, |task| task())',
      ],
    },
  },
  'swarm-roadmap': {
    filter: 'all swarm roadmap tiers',
    changes: {
      'the child receives another brief': ['("brief", json.encode(input.brief))', '("brief", json.encode("Different scope. " + input.brief))'],
      'the child uses another Ratio target': ['package: "user:implement-node"', 'package: "user:other"'],
    },
  },
};

const verifyMutant = ({ ratio, dir, withs, name, filter, report }, [title, [old, changed]]) => {
  const temp = mkdtempSync(join(tmpdir(), 'mutant-'));
  try {
    const copy = join(temp, name);
    cpSync(dir, copy, { recursive: true });
    const sourcePath = join(copy, 'main.ratio');
    const source = readFileSync(sourcePath, 'utf8').replace(/\r\n/g, '\n');
    if (!source.includes(old)) return [`counter-proof "${title}": the text to change is gone`];
    writeFileSync(sourcePath, source.replace(old, () => changed));
    const check = runRatio(ratio, ['check', copy, ...withs]);
    if (check.status !== 0) return [`counter-proof "${title}": the changed package does not check\n${commandOutput(check)}`];
    const { problems } = verifyPackage(ratio, copy, name, withs, filter);
    const evidence = problems.find((problem) => / tier \d+: step \d+: /.test(problem));
    report(`counter-proof "${title}": ${evidence ? 'rejected' : 'NOT PROVEN'} ${evidence?.slice(0, 300) ?? ''}`);
    return evidence ? [] : [`counter-proof "${title}": no dispatch difference\n${problems.join('\n')}`];
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
};

/** Each altered package must typecheck and its fake-host tape must differ from the script's golden. */
export const counterProofs = (ratio, dir, withs, report, name = 'innovate') => {
  const { filter, changes } = COUNTER_PROOFS[name];
  return Object.entries(changes).flatMap((change) => verifyMutant({ ratio, dir, withs, name, filter, report }, change));
};

/** The `run` test reaches the real adapter; the testing host refuses the agents, and the tape shows the attempts. */
export const adapterProblems = (tapes) => {
  const spawned = tapes.flatMap((tape) => tape.split('\n')).filter((line) => line.includes('"b":"agents.spawn_as"'));
  const branches = new Set(spawned.map((line) => line.match(/\.b\d+\//)?.[0]).filter(Boolean));
  return spawned.length === 5 && branches.size === 5 ? [] : [`innovate run(): expected 5 concurrent agent starts, saw ${spawned.length} in ${branches.size} branches`];
};

const verify = (ratio) => {
  const withs = [join(root, 'ratio/wf_support')];
  const problems = PARITY.flatMap((name) => {
    const found = verifyPackage(ratio, join(root, 'orchestrations', name), name, withs);
    return name === 'innovate' ? [...found.problems, ...adapterProblems(found.tapes)] : found.problems;
  });
  if (!problems.length) process.stdout.write(`parity: ${PARITY.join(', ')} equal the scripts\n`);
  for (const name of Object.keys(COUNTER_PROOFS)) {
    const report = (line) => process.stdout.write(`${line}\n`);
    problems.push(...counterProofs(ratio, join(root, 'orchestrations', name), withs, report, name));
  }
  for (const problem of problems) process.stderr.write(`${problem}\n`);
  return problems.length ? 1 : 0;
};

const main = async (argv) => {
  if (argv[0] === '--verify') {
    const files = await stale();
    if (files.length) throw new Error('Strict and legacy replay fixtures must be generated before verification');
    return verify(resolve(argv[1]));
  }
  const files = await stale();
  if (argv.includes('--write')) {
    for (const { path, text } of files) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    return 0;
  }
  for (const { path } of files) process.stderr.write(`${path} is stale: node .github/ratio-parity.mjs --write\n`);
  return files.length ? 1 : 0;
};

if (isMain(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
