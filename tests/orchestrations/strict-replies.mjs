import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { difference } from '../../.github/ratio-parity.mjs';
import { loadOrchestration } from '../../scripts/orchestrations/contracts.mjs';
import { runWorkflow } from '../../scripts/orchestrations/runtime.mjs';
import { replyProblems } from '../../scripts/orchestrations/schema.mjs';
import { command, invoke } from '../../scripts/workflows/backend.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const version = 'ratio-strict-v1';
const loaded = (name) => loadOrchestration(root, name);
const artifact = (name, file) => JSON.parse(readFileSync(new URL('../../orchestrations/' + name + '/' + file, import.meta.url)));

async function migration(change) {
  const { source, fixture } = loaded('migrate');
  const tier = 1;
  const schemas = artifact('migrate', 'golden/strict-reply-schemas.txt');
  const schema = JSON.stringify(schemas.Inventory);
  const body = change ? source.replace(schema, () => JSON.stringify(change(schemas.Inventory))) : source;
  return runWorkflow({ source: body, args: { ...fixture.args, replyFormat: version, tier }, tier, fixture });
}

test('required and extra-property schema changes fail exact comparison with still-valid replies', async () => {
  const profile = artifact('migrate', 'fixtures/strict.json').tiers[1].calls;
  const ok = await migration();
  assert.equal(ok.error, null);
  assert.equal(profile[0].id.split('|').at(-1), ok.trace[0].schema);
  const changes = [
    (schema) => ({ ...schema, required: ['sets'] }),
    (schema) => ({ ...schema, additionalProperties: true }),
  ];
  for (const change of changes) {
    const run = await migration(change);
    assert.equal(run.error, null);
    assert.deepEqual(run.result, ok.result);
    assert.deepEqual(run.trace.map(({ schema, ...event }) => event), ok.trace.map(({ schema, ...event }) => event));
    const revised = structuredClone(profile);
    revised[0].id = revised[0].id.replace(/[^|]+$/, run.trace[0].schema);
    assert.match(difference(profile, revised), /^step 1: /);
  }
});

test('strict reply forwarding preserves the schema and rejects unknown or missing properties', async () => {
  const schema = artifact('migrate', 'golden/strict-reply-schemas.txt').Inventory;
  const call = { prompt: 'Canned inventory', schema };
  const argv = command('antigravity', call);
  assert.equal(argv[argv.indexOf('--json-schema') + 1], JSON.stringify(schema));
  const mock = (reply) => async () => JSON.stringify(reply);
  const valid = { sets: [['src/a']], report: 'inventory' };
  const extension = { ...valid, extension: 'retained by the default format' };
  assert.deepEqual(await invoke('antigravity', call, '.', mock(valid)), valid);
  await assert.rejects(invoke('antigravity', call, '.', mock(extension)), /invalid JSON or schema/);
  await assert.rejects(invoke('antigravity', call, '.', mock({ sets: valid.sets })), /invalid JSON or schema/);
  const { additionalProperties, ...legacy } = schema;
  assert.deepEqual(await invoke('antigravity', { ...call, schema: legacy }, '.', mock(extension)), extension);
  for (const backend of ['codex', 'gemini-cli']) assert.throws(() => command(backend, call), /cannot forward strict/);
});

test('the roadmap has no strict reply format, so it refuses one instead of ignoring it', async () => {
  const { source, fixture } = loaded('swarm-roadmap');
  const run = await runWorkflow({ source, args: { ...fixture.args, replyFormat: version, tier: 1 }, tier: 1, fixture });
  assert.equal(run.result.status, 'refused');
  assert.match(run.result.error, /replyFormat/);
  assert.deepEqual(run.trace, []);
});
