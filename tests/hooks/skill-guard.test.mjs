import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { roleOf } from '../../scripts/hooks/skill-guard.mjs';
import {
  REPO_ROOT, decisionOf, makeTmp, readJsonl, reasonOf, rmTmp, runHookScript,
} from './helpers.mjs';

// tool_input.skill is the field name the host sends (live transcripts record {"name":"Skill","input":{"skill":"..."}}).
const run = (skill, extra = {}, env = {}) => runHookScript('skill-guard', {
  hook_event_name: 'PreToolUse', tool_name: 'Skill', tool_input: { skill }, session_id: 's1', ...extra,
}, env);

const ROOT_SKILLS = ['implementation-planning', 'review-gates', 'recovery', 'git-publication', 'dispatch', 'pursue', 'swarm'];
const LEAF = { agent_id: 'a1', agent_type: 'doctrine:implementer' };
const CRITIC = { agent_id: 'a2', agent_type: 'doctrine:critic' };

describe('skill-guard', () => {
  test('the seven root skills are the ones whose SKILL.md says Role: root', () => {
    const dir = path.join(REPO_ROOT, 'skills');
    const roots = fs.readdirSync(dir).filter((d) => {
      try {
        return roleOf(fs.readFileSync(path.join(dir, d, 'SKILL.md'), 'utf8')) === 'root';
      } catch {
        return false;
      }
    });
    assert.deepEqual(roots.sort(), [...ROOT_SKILLS].sort());
  });

  for (const [who, extra] of [['leaf', LEAF], ['critic', CRITIC], ['general-purpose leaf', { agent_id: 'a3', agent_type: 'general-purpose' }]]) {
    for (const s of ROOT_SKILLS) {
      test(`${who}: doctrine:${s} is denied`, () => {
        const r = run(`doctrine:${s}`, extra);
        assert.equal(r.status, 0);
        assert.equal(decisionOf(r), 'deny');
        assert.match(reasonOf(r), /^DOCTRINE-DENY:root-only-skill: /);
      });
    }
  }

  test('a bare root skill name is denied for a leaf', () => {
    assert.equal(decisionOf(run('recovery', LEAF)), 'deny');
    assert.equal(decisionOf(run('/review-gates', LEAF)), 'deny');
  });

  test('the fallback field spellings are read', () => {
    const r1 = runHookScript('skill-guard', { hook_event_name: 'PreToolUse', tool_name: 'Skill', tool_input: { command: 'doctrine:dispatch' }, ...LEAF });
    assert.equal(decisionOf(r1), 'deny');
    const r2 = runHookScript('skill-guard', { hook_event_name: 'PreToolUse', tool_name: 'Skill', tool_input: { name: 'doctrine:recovery' }, ...LEAF });
    assert.equal(decisionOf(r2), 'deny');
  });

  test('a shared skill is allowed for a leaf and the critic', () => {
    for (const extra of [LEAF, CRITIC]) {
      for (const s of ['doctrine:debugging', 'debugging', 'doctrine:research']) assert.equal(run(s, extra).stdout, '', s);
    }
  });

  test('another plugin\'s skill of the same name is allowed', () => {
    assert.equal(run('other-plugin:recovery', LEAF).stdout, '');
  });

  test('root (no agent_id) is unaffected', () => {
    for (const s of ROOT_SKILLS) {
      assert.equal(run(`doctrine:${s}`).stdout, '', s);
      assert.equal(run(`doctrine:${s}`, { agent_id: '' }).stdout, '', s);
      assert.equal(run(`doctrine:${s}`, { agent_type: 'reviewer' }).stdout, '', s);
    }
  });

  test('other tools are untouched', () => {
    const r = runHookScript('skill-guard', { hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { skill: 'doctrine:dispatch' }, ...LEAF });
    assert.equal(r.stdout, '');
  });

  test('garbage input fails open', () => {
    for (const g of ['', 'not json', '{', '[]', 'null', '{"tool_name":"Skill"']) {
      const r = runHookScript('skill-guard', g);
      assert.equal(r.status, 0);
      assert.equal(r.stdout, '');
    }
    for (const ti of [null, 'doctrine:dispatch', 42, {}, { skill: 7 }]) {
      const r = runHookScript('skill-guard', { hook_event_name: 'PreToolUse', tool_name: 'Skill', tool_input: ti, ...LEAF });
      assert.equal(r.status, 0);
      assert.equal(r.stdout, '', JSON.stringify(ti));
    }
  });

  test('an unreadable skills index fails open and logs', () => {
    const tmp = makeTmp();
    try {
      const data = path.join(tmp, 'data');
      const r = run('doctrine:dispatch', LEAF, { CLAUDE_PLUGIN_ROOT: path.join(tmp, 'missing'), CLAUDE_PLUGIN_DATA: data });
      assert.equal(r.status, 0);
      assert.equal(r.stdout, '');
      const log = readJsonl(path.join(data, 'hook-errors.jsonl'));
      assert.equal(log.length, 1);
      assert.equal(log[0].hook, 'skill-guard');
      assert.match(log[0].reason, /skills index unreadable/);
    } finally {
      rmTmp(tmp);
    }
  });

  test('a missing skill name fails open and logs', () => {
    const tmp = makeTmp();
    try {
      const data = path.join(tmp, 'data');
      const r = runHookScript('skill-guard', { hook_event_name: 'PreToolUse', tool_name: 'Skill', tool_input: {}, ...LEAF }, { CLAUDE_PLUGIN_DATA: data });
      assert.equal(r.stdout, '');
      assert.match(readJsonl(path.join(data, 'hook-errors.jsonl'))[0]?.reason ?? '', /no skill name/);
    } finally {
      rmTmp(tmp);
    }
  });
});

describe('skill-guard roleOf with a Lane tag', () => {
  const skill = (line) => `---\nname: x\ndescription: d\n---\n# X\n\n${line}\n`;
  for (const lane of ['core', 'claude', 'imperium']) {
    test(`Lane: ${lane} keeps the role word`, () => {
      assert.equal(roleOf(skill(`Role: root. Lane: ${lane}. Load when: x.`)), 'root');
      assert.equal(roleOf(skill(`Role: shared. Lane: ${lane}. Load when: x.`)), 'shared');
    });
  }
  test('an untagged line still parses', () => {
    assert.equal(roleOf(skill('Role: root. Load when: x.')), 'root');
  });
});
