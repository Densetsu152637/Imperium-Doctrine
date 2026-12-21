import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runWorkflow } from '../../scripts/orchestrations/trace.mjs';

const load = (file) => readFileSync(new URL('../../' + file, import.meta.url), 'utf8');
const repoKey = 'acme/project';

for (const [name, key, value] of [
  ['review-fix', 'repoKeys', { app: repoKey }],
  ['swarm-roadmap', 'repoKeys', { example: repoKey }],
  ['capture-rule', 'repoKey', repoKey],
  ['land-chain', 'repoKey', repoKey],
]) {
  test(name + ' passes repository keys to its writer workflow', async () => {
    const fixture = JSON.parse(load('orchestrations/' + name + '/fixture.json'));
    const source = load('workflows/' + name + '.js');
    const run = await runWorkflow({ source, args: { ...fixture.args, [key]: value }, tier: 2, fixture });
    const child = run.children.find(({ name }) => /implement-node|fix-round/.test(name));
    assert.equal(child?.input.repoKey, repoKey);
  });
}

test('CI fix preflight tells the writer to apply the owner setting and honor host refusals', async () => {
  const fixture = JSON.parse(load('orchestrations/fix-round/fixture.json'));
  const source = load('workflows/fix-round.js');
  let fixPrompt;
  const dispatch = (prompt, options) => {
    if (options.label === 'fix:r1') fixPrompt = prompt;
    return fixture.agents[options.label];
  };
  await runWorkflow({
    source, args: { ...fixture.args, preflight: ['cargo build', 'cargo test'] }, tier: 2, fixture, dispatch,
  });
  assert.match(fixPrompt, /read the owner override file/);
  assert.match(fixPrompt, /builds_use_hardware_lock: false, skip the explicit lease for build commands only/);
  assert.match(fixPrompt, /honor any host-enforced lock or refusal/);
  assert.match(fixPrompt, /cargo build.*cargo test/);
});
