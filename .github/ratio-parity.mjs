#!/usr/bin/env node
// Keep a Ratio package and the workflow script it mirrors on the same inputs:
//   - orchestrations/<name>/prompts.json holds the prompt texts once. They are written into the script and the
//     package between `doctrine:prompts` markers, because a workflow script cannot read a file.
//   - orchestrations/<name>/fixtures/parity.json holds what the package's `ratio test` compares with: the script's
//     fixture, its golden trace (without schema hashes) and the result the script returns at each tier.
//   node .github/ratio-parity.mjs           check that the generated text is current (exit 1 if not)
//   node .github/ratio-parity.mjs --write   regenerate it
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from '../scripts/hooks/lib/hook-io.mjs';
import { runWorkflow } from '../scripts/orchestrations/runtime.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The packages whose `ratio test` compares with the script's golden trace and result. */
export const PARITY = ['innovate', 'triage-ci'];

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

const fixtureText = async (name, source) => {
  const fixture = json(`orchestrations/${name}/fixture.json`);
  const golden = json(`orchestrations/${name}/trace.golden.json`);
  const tiers = {};
  for (const [tier, events] of Object.entries(golden)) {
    const run = await runWorkflow({ source, args: { ...fixture.args, tier: Number(tier) }, tier: Number(tier), fixture });
    if (run.error) throw new Error(`${name} tier ${tier}: ${run.error}`);
    tiers[tier] = { calls: events.map(({ schema, ...event }) => event), result: run.result };
  }
  return `${JSON.stringify({ args: fixture.args, agents: fixture.agents ?? {}, tiers }, null, 1)}\n`;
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
    files.push({ path: `orchestrations/${name}/fixtures/parity.json`, text: await fixtureText(name, script) });
  }
  return files;
};

/** The generated files that differ from what is on disk. */
export const stale = async () => (await generated()).filter(({ path, text }) => !existsSync(join(root, path)) || read(path) !== text);

const main = async (argv) => {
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
