import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { handle as policy } from '../../scripts/hooks/pursue-policy.mjs';
import { decisionOf, reasonOf, runHookScript } from '../hooks/helpers.mjs';
import { makeTmp, replay, rmTmp } from './helpers.mjs';

const NOW = 1797883200000;
const SIX_HOURS = 6 * 60 * 60 * 1000;
const USAGE = { 'usage.claudeImplementerMaxPct': 90 };
const LOCAL = { 'local.environment': 'imperium', 'local.requireLocks': ['gpu', 'vram'] };
const MODEL_PIN = { 'dispatch.model.PINNED-1': 'opus' };
const START = 'mcp__imperium__start_session';
const SEND = 'mcp__imperium__send_message';
const owner = (id, policy, more = {}) => ({ id, kind: 'owner', policy, ...more });

function write(file, contents) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, contents);
}

function fixture(t) {
  const dir = makeTmp();
  t.after(() => rmTmp(dir));
  const env = {
    DOCTRINE_PURSUE_POLICY: '1', DOCTRINE_DATA_DIR: dir,
    CLAUDE_PLUGIN_OPTION_WORKFLOWDIR: dir, DOCTRINE_PURSUE_HARDWARE_ROOT: join(dir, 'hw'),
  };
  const ledgerPath = join(dir, 'pursue', 'ledger.jsonl');
  const ledger = (...rows) => write(ledgerPath, rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
  const usagePath = join(dir, 'pursue', 'policy', 'claude-usage.json');
  const reading = (percent, age = 0) => write(usagePath, JSON.stringify({
    schema: 'doctrine-pursue-usage/1', observedAt: NOW - age, percent,
  }));
  const bind = (request, more = {}) => {
    const { session_id: session, tool_use_id: toolUseId, tool_name: tool } = request;
    const file = join(dir, 'pursue', 'policy', session, toolUseId + '.json');
    write(file, JSON.stringify({
      schema: 'doctrine-pursue-dispatch/1', session, toolUseId, tool,
      observedAt: NOW, expiresAt: NOW + 60_000, task: 'PINNED-1',
      class: 'maintenance', security: false, model: 'opus', ...more,
    }));
  };
  const lease = (label, amounts, more = {}) => {
    const file = join(dir, 'hw', 'v2', 'leases', label, 'lease.json');
    write(file, JSON.stringify({
      v: 2, sessionId: 'parent', agentId: '', heartbeatAt: NOW, kind: 'external', amounts, ...more,
    }));
  };
  return { dir, env, ledgerPath, ledger, usagePath, reading, bind, lease };
}

function pre(tool, args, call = 'call', session = 'parent') {
  return { hook_event_name: 'PreToolUse', tool_name: tool, tool_input: args, session_id: session, tool_use_id: call };
}

function launch(id = 'call', model = 'opus', session = 'parent', profile = 'implementer') {
  return pre('Agent', { subagent_type: 'doctrine:' + profile, prompt: 'repo: owner/project', model }, id, session);
}

const decision = (out) => out?.hookSpecificOutput?.permissionDecision;
const reason = (out) => out?.hookSpecificOutput?.permissionDecisionReason ?? '';
const warning = (out) => out?.hookSpecificOutput?.additionalContext ?? '';

export const CASES = [
  replay('policy-deny', async (t) => {
    const facts = fixture(t);
    facts.ledger(owner('D-OWN-004', USAGE), owner('D-OWN-005', LOCAL));
    facts.reading(90);
    assert.match(reason(await policy(launch(), facts.env, NOW)), /D-OWN-004.*Aedile/);
    facts.reading(89.99);
    assert.equal(await policy(launch(), facts.env, NOW), null);
    facts.reading(90, SIX_HOURS);
    assert.equal(decision(await policy(launch(), facts.env, NOW)), 'deny');
    facts.reading(80, SIX_HOURS);
    assert.equal(await policy(launch(), facts.env, NOW), null);
    facts.reading(80, SIX_HOURS + 1);
    assert.match(reason(await policy(launch(), facts.env, NOW)), /D-OWN-004.*six hours/);
    assert.equal(await policy(launch('critic', 'opus', 'parent', 'critic'), facts.env, NOW), null);
    facts.reading(90);
    assert.equal(decision(await policy({ ...launch(), tool_name: 'Task' }, facts.env, NOW)), 'deny');

    const start = pre(START, { environment: 'imperium', model: 'opus', prompt: 'repo: owner/project' });
    facts.bind(start, { target: { session: null, environment: 'imperium' } });
    facts.lease('gpu', { gpu: 1 });
    facts.lease('vram', { vram: 1 }, { sessionId: 'different-parent' });
    assert.match(reason(await policy(start, facts.env, NOW)), /D-OWN-005.*GPU, VRAM/);
    facts.lease('vram', { vram: 1 }, { kind: 'reservation', reservedUntil: NOW + 1000 });
    assert.match(reason(await policy(start, facts.env, NOW)), /D-OWN-005.*leases/);
    facts.lease('vram', { vram: 1 }, { heartbeatAt: NOW + 1 });
    assert.equal(decision(await policy(start, facts.env, NOW)), 'deny');
    facts.lease('vram', { vram: 1 }, { heartbeatAt: NOW - 120_001 });
    assert.equal(decision(await policy(start, facts.env, NOW)), 'deny');
    facts.lease('vram', { vram: 1 });
    assert.equal(await policy(start, facts.env, NOW), null);

    const send = pre(SEND, { session_id: 'target', text: 'environment: imperium' }, 'send');
    assert.match(reason(await policy(send, facts.env, NOW)), /D-OWN-005.*invocation evidence/);
    facts.bind(send, { target: { session: 'different-target', environment: 'imperium' } });
    assert.equal(decision(await policy(send, facts.env, NOW)), 'deny');
    facts.bind(send, { target: { session: 'target', environment: 'outside' } });
    assert.match(reason(await policy(send, facts.env, NOW)), /D-OWN-005.*environment/);
    facts.bind(send, { target: { session: 'target', environment: 'imperium' } });
    assert.equal(await policy(send, facts.env, NOW), null);

    facts.ledger(owner('D-OWN-004', USAGE), owner('D-OWN-005', LOCAL), owner('PINS', MODEL_PIN));
    const bare = pre(START, { environment: 'imperium', prompt: 'repo: owner/project' }, 'bare');
    facts.bind(bare, { target: { session: null, environment: 'imperium' } });
    assert.match(reason(await policy(bare, facts.env, NOW)), /model-pin/);
    assert.equal(await policy(start, facts.env, NOW), null);
    assert.equal(await policy(send, facts.env, NOW), null);
    for (const tool of ['Agent', 'Task']) {
      const unselected = pre(tool, { subagent_type: 'doctrine:critic', prompt: 'repo: owner/project' }, 'unselected');
      facts.bind(unselected);
      assert.match(reason(await policy(unselected, facts.env, NOW)), /model-pin/);
    }
  }),

  replay('policy-allow', async (t) => {
    const facts = fixture(t);
    facts.ledger(owner('D-OWN-004', USAGE), owner('AUDIT', { 'usage.claudeImplementerMaxPct': 0 }, { active: false }));
    assert.match(warning(await policy(launch(), facts.env, NOW)), /usage is unavailable/);
    facts.reading(79.99, SIX_HOURS + 1);
    assert.match(warning(await policy(launch(), facts.env, NOW)), /over six hours old/);
    facts.reading(89);
    assert.equal(await policy(launch(), facts.env, NOW), null);
    const raw = runHookScript('pursue-policy', '{', { ...facts.env, DOCTRINE_PURSUE_POLICY: '' });
    assert.equal(raw.status, 0);
    assert.equal(raw.stdout, '');
  }),

  replay('policy-no-allow', async (t) => {
    const facts = fixture(t);
    facts.ledger(owner('BASE', USAGE), owner('PIN', MODEL_PIN, { scope: 'maintenance' }));
    facts.reading(30);
    const wrong = launch('pin', 'sonnet');
    facts.bind(wrong, { model: 'sonnet' });
    assert.match(reason(await policy(wrong, facts.env, NOW)), /model-pin/);
    facts.bind(wrong, { model: 'sonnet', class: 'feature' });
    assert.equal(await policy(wrong, facts.env, NOW), null);
    facts.bind(wrong, { model: 'sonnet', task: 'OTHER-1' });
    assert.equal(await policy(wrong, facts.env, NOW), null);
    const right = launch('right', 'opus');
    facts.bind(right);
    assert.equal(await policy(right, facts.env, NOW), null);
    const warningOnly = await policy(right, facts.env, NOW + 1, async () => ({
      hookSpecificOutput: { permissionDecision: 'allow' },
    }));
    assert.equal(warningOnly, null);
    const absentSelector = { ...right, tool_input: { prompt: 'repo: owner/project', subagent_type: 'doctrine:implementer' } };
    assert.match(reason(await policy(absentSelector, facts.env, NOW)), /model-pin/);

    facts.ledger(owner('BASE', USAGE), owner('TIGHT', { 'usage.claudeImplementerMaxPct': 25 },
      { scope: 'security-boundary', overrides: ['BASE'] }));
    facts.bind(right, { security: true, class: 'feature' });
    assert.match(reason(await policy(right, facts.env, NOW)), /D-OWN-004/);
    facts.bind(right, { security: false, class: 'feature' });
    assert.equal(await policy(right, facts.env, NOW), null);
  }),

  replay('policy-fail-closed', async (t) => {
    const facts = fixture(t);
    const invoked = runHookScript('pursue-policy', '{', facts.env);
    assert.equal(invoked.status, 0);
    assert.equal(decisionOf(invoked), 'deny');
    assert.match(reasonOf(invoked), /D-OWN-012/);
    let attempted = 0;
    const reserve = async () => { attempted += 1; throw new Error('fixture fault'); };
    assert.match(reason(await policy(launch(), facts.env, NOW, reserve)), /D-OWN-012.*ledger.jsonl/);
    write(facts.ledgerPath, '{');
    assert.match(reason(await policy(launch(), facts.env, NOW, reserve)), /D-OWN-012.*ledger.jsonl/);
    facts.ledger(owner('BASE', USAGE), owner('CONFLICT', { 'usage.claudeImplementerMaxPct': 40 }));
    assert.match(reason(await policy(launch(), facts.env, NOW, reserve)), /D-OWN-012.*ambiguous/);
    facts.ledger(owner('BASE', USAGE), owner('PINS', MODEL_PIN));
    const unsafeClaim = launch();
    unsafeClaim.tool_input.prompt += '\ntask: PINNED-1\nmodel: opus';
    assert.match(reason(await policy(unsafeClaim, facts.env, NOW, reserve)), /D-OWN-012.*invocation evidence/);
    facts.bind(unsafeClaim, { toolUseId: 'different-call' });
    assert.equal(decision(await policy(unsafeClaim, facts.env, NOW, reserve)), 'deny');
    facts.bind(unsafeClaim, { observedAt: NOW - 60_000, expiresAt: NOW });
    assert.equal(decision(await policy(unsafeClaim, facts.env, NOW, reserve)), 'deny');
    facts.ledger(owner('BASE', USAGE));
    write(facts.usagePath, '{');
    assert.match(reason(await policy(launch(), facts.env, NOW, reserve)), /D-OWN-012.*claude-usage.json/);
    facts.reading(10, -1);
    assert.equal(decision(await policy(launch(), facts.env, NOW, reserve)), 'deny');
    assert.equal(attempted, 0);
    facts.reading(10);
    assert.match(reason(await policy(launch(), facts.env, NOW, reserve)), /D-OWN-002.*writer registry/);
    assert.equal(attempted, 1);
  }),

  replay('policy-writer-reuse', async (t) => {
    const facts = fixture(t);
    facts.ledger(owner('D-OWN-004', USAGE));
    write(join(facts.dir, 'local-paths', 'overrides.md'), 'implementers_per_repo: 1\n');
    const db = join(facts.dir, 'writer-registry.sqlite');
    facts.reading(90);
    assert.equal(decision(await policy(launch('denied'), facts.env, NOW)), 'deny');
    assert.equal(existsSync(db), false);
    facts.reading(20);
    assert.equal(await policy(launch('first'), facts.env, NOW), null);
    const rejection = await policy(launch('second', 'opus', 'other-parent'), facts.env, NOW);
    assert.equal(decision(rejection), 'deny');
    assert.match(reason(rejection), /D-OWN-002.*implementers_per_repo.*writer registry.*cap of 1/);
    const list = runHookScript('writer-cap', '', facts.env, { args: ['list'] });
    assert.equal(list.status, 0);
    assert.deepEqual(list.json.map(({ call }) => call), ['first']);
    const disabled = await policy(launch('third', 'opus', 'third-parent'), { ...facts.env, DOCTRINE_PURSUE_POLICY: '0' }, NOW);
    assert.match(reason(disabled), /^DOCTRINE-DENY:writer-cap: Writer cap of 1/);
  }),
];
