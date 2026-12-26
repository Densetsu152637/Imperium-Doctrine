#!/usr/bin/env node
// Keep a Ratio package and the workflow script it mirrors on the same inputs:
//   - orchestrations/<name>/prompts.json holds the prompt texts once. They are written into the script and the
//     package between `doctrine:prompts` markers, because a workflow script cannot read a file.
//   - orchestrations/<name>/fixtures/parity.json holds what the package's `ratio test` compares with: the script's
//     fixture, its golden trace (without schema hashes) and the result the script returns at each tier.
//   node .github/ratio-parity.mjs           check that the generated text is current (exit 1 if not)
//   node .github/ratio-parity.mjs --write   regenerate it
//   node .github/ratio-parity.mjs --verify <ratio program>   compare the calls each package makes under `ratio test`
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from '../scripts/hooks/lib/hook-io.mjs';
import { runWorkflow } from '../scripts/orchestrations/runtime.mjs';
import { formatGolden } from '../scripts/orchestrations/trace.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The packages whose `ratio test` compares with the script's golden trace and result. */
export const PARITY = ['innovate', 'triage-ci', 'migrate', 'research', 'swarm-review'];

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

/** Extra fixtures for paths the contract's fixture does not reach; each has its own golden made from the script. */
const SCENARIOS = { 'triage-ci': ['checks'] };

const scenarioFiles = async (name, source, scenario) => {
  const prefix = scenario ? `${scenario}.` : '';
  const fixture = json(`orchestrations/${name}/${prefix}fixture.json`);
  const goldenPath = `orchestrations/${name}/${scenario ? `${scenario}.golden.json` : 'trace.golden.json'}`;
  const contract = json(`orchestrations/${name}/contract.json`);
  const traces = {};
  const tiers = {};
  const script = [];
  for (const tier of contract.tiers) {
    const models = new WeakMap();
    const run = await runWorkflow({
      source, args: { ...fixture.args, tier }, tier, fixture,
      observe: (options, event) => models.set(event, options.model),
    });
    if (run.error) throw new Error(`${name} tier ${tier}: ${run.error}`);
    traces[tier] = run.trace;
    // The extra golden is written from this run; the contract's golden is read, never written.
    const observed = formatGolden({ [tier]: run.trace });
    if (!scenario && observed !== formatGolden({ [tier]: json(goldenPath)[tier] })) {
      throw new Error(`${name} tier ${tier}: script trace disagrees with ${goldenPath}`);
    }
    const calls = run.trace.map((event) => {
      const [barrier, branch] = run.concurrent.get(event) ?? [null, null];
      const path = run.branchPaths.get(event) ?? [];
      return { id: identity(event, models.get(event)), label: event.label, barrier, branch, ...(path.length > 1 ? { path } : {}) };
    });
    tiers[tier] = { calls, result: run.result };
    script.push({ when: { path: `tier:${tier}` }, ok: true, text: `PARITY-TIER:${tier}` });
    for (const call of calls) {
      script.push({ when: { path: `label:${call.label}` }, ok: true, text: 'seen' });
      script.push({ when: { path: `call:${call.id}` }, ok: true, text: `PARITY:${call.id}` });
    }
  }
  const data = { args: fixture.args, agents: fixture.agents ?? {}, script, tiers };
  const files = [{ path: `orchestrations/${name}/fixtures/${scenario ?? 'parity'}.json`, text: `${JSON.stringify(data, null, 1)}\n` }];
  if (scenario) files.unshift({ path: goldenPath, text: formatGolden(traces) });
  return files;
};

/** Every generated file as { path, text }. */
export const generated = async () => {
  const files = [];
  for (const name of PARITY) {
    let script = read(`workflows/${name}.js`);
    if (existsSync(join(root, `orchestrations/${name}/prompts.json`))) {
      const prompts = json(`orchestrations/${name}/prompts.json`);
      for (const [path, block] of [[`workflows/${name}.js`, scriptBlock(prompts)], [`orchestrations/${name}/main.ratio`, ratioBlock(prompts)]]) {
        const text = withBlock(read(path), block);
        if (text === null) throw new Error(`${path}: missing ${BEGIN} / ${END}`);
        if (path.endsWith('.js')) script = text;
        files.push({ path, text });
      }
    }
    for (const scenario of [null, ...(SCENARIOS[name] ?? [])]) files.push(...await scenarioFiles(name, script, scenario));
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

/** `ratio test` one package folder and compare each recorded tier with its fixtures. Returns problems. */
export const verifyPackage = (ratio, dir, name, withs) => {
  const tapes = mkdtempSync(join(tmpdir(), 'tapes-'));
  const args = ['test', dir, '--keep-tapes', tapes, ...withs.flatMap((path) => ['--with', path])];
  const run = spawnSync(ratio, args, { cwd: root, encoding: 'utf8' });
  const problems = run.status === 0 ? [] : [`${name}: ratio test failed\n${run.stdout}${run.stderr}`];
  const texts = readdirSync(tapes).filter((file) => file.endsWith('.jsonl')).map((file) => readFileSync(join(tapes, file), 'utf8'));
  for (const scenario of ['parity', ...(SCENARIOS[name] ?? [])]) {
    const data = JSON.parse(readFileSync(join(dir, 'fixtures', `${scenario}.json`), 'utf8'));
    for (const [tier, { calls }] of Object.entries(data.tiers)) {
      // The existing triage-ci no-agent test rejects every dispatch and currently writes no marker.
      if (name === 'triage-ci' && scenario === 'parity' && !calls.length) continue;
      const matches = texts.map((tape) => dispatches(tape, name === "triage-ci" ? "parity" : scenario)[tier]).filter((made) => made !== undefined);
      const found = matches.length === 1 ? difference(calls, matches[0])
        : `expected one marked tape, found ${matches.length}`;
      if (found) problems.push(`${name} ${scenario} tier ${tier}: ${found}`);
    }
  }
  rmSync(tapes, { recursive: true, force: true });
  return { problems, tapes: texts };
};

/** Changes to the `innovate` package that the comparison must reject, each as [old text, new text]. */
export const MUTANTS = {
  'lenses run one after another': ['list.map(workflow.parallel(branches), |branch| host.settled(branch))', 'list.map(requests, |request| adapter.ideate(request.options, request.brief))'],
  'the judge is called twice': ['{ adapter.judge(asked.options, asked.brief) }', '{\n    let _ = adapter.judge(asked.options, asked.brief)\n    adapter.judge(asked.options, asked.brief)\n  }'],
  'the judge gets another model role': ['label: "judge", profile: "critic", tier: standard', 'label: "judge", profile: "critic", tier: basic'],
  'one word of a prompt changes': ['cheapest test', 'cheapest check'],
  'one agent is dropped': ['list.map(requests, |request| ||', 'list.map(list.drop(requests, 1), |request| ||'],
};

/** Each mutant must still pass `ratio check` and must be reported as different. */
export const counterProofs = (ratio, dir, withs, report) => Object.entries(MUTANTS).flatMap(([title, [old, changed]]) => {
  const copy = join(mkdtempSync(join(tmpdir(), 'mutant-')), 'innovate');
  cpSync(dir, copy, { recursive: true });
  const source = readFileSync(join(copy, 'main.ratio'), 'utf8').replace(/\r\n/g, '\n');
  if (!source.includes(old)) return [`counter-proof "${title}": the text to change is gone`];
  writeFileSync(join(copy, 'main.ratio'), source.replace(old, () => changed));
  const check = spawnSync(ratio, ['check', copy, ...withs], { cwd: root, encoding: 'utf8' });
  if (check.status !== 0) return [`counter-proof "${title}": the changed package does not check\n${check.stdout}${check.stderr}`];
  const { problems } = verifyPackage(ratio, copy, 'innovate', withs);
  report(`counter-proof "${title}": ${problems.length ? 'rejected' : 'ACCEPTED'} ${problems.find((problem) => / tier \d: /.test(problem))?.slice(0, 300) ?? ''}`);
  return problems.length ? [] : [`counter-proof "${title}": the comparison accepted it`];
});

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
  problems.push(...counterProofs(ratio, join(root, 'orchestrations/innovate'), withs, (line) => process.stdout.write(`${line}\n`)));
  for (const problem of problems) process.stderr.write(`${problem}\n`);
  return problems.length ? 1 : 0;
};

const main = async (argv) => {
  if (argv[0] === '--verify') return verify(resolve(argv[1]));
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
