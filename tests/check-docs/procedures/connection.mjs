import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { collectAnchors, LINK_RE, linkRel, section } from '../../../scripts/check-docs/markdown.mjs';
import { openStore } from '../../../scripts/context/store.mjs';
import { parse as parseAntigravity } from '../../../scripts/hooks/hosts/antigravity.mjs';
import { parse as parseClaude } from '../../../scripts/hooks/hosts/claude.mjs';
import { parse as parseCodex } from '../../../scripts/hooks/hosts/codex.mjs';
import { renderPackage } from '../../../scripts/hosts/lib/pack.mjs';
import { loadRegistry } from '../../../scripts/hosts/lib/registry.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const guide = 'guides/host-connectors.md';
const messages = 'skills/everyday-tasks/messages.md';
const health = 'guides/context-output.md';
const read = (path) => readFileSync(join(root, path), 'utf8').replaceAll('\r\n', '\n');
const links = (path, text) => [...text.matchAll(LINK_RE)].map((match) => linkRel(root, path, match[1]));

test('root and leaf entrances remain present alongside the shared procedure in each rendered host', () => {
  const { hosts, errors } = loadRegistry(root);
  assert.deepEqual(errors, []);
  for (const host of hosts) {
    const { contents, metadata } = renderPackage(host, { root });
    const entry = contents.get('AGENTS.md').toString('utf8');
    for (const role of ['root', 'leaf']) {
      const entrance = `workflows/AGENTS.${role}.md`;
      assert.ok(links('AGENTS.md', entry).includes(entrance), `${host.id}: ${role} entrance`);
      assert.ok(contents.has(entrance), `${host.id}: ${role} instructions`);
    }
    const packagedGuide = contents.get(guide);
    assert.ok(packagedGuide, `${host.id}: shared guide for a scoped assignment`);
    const healthSection = section(packagedGuide.toString('utf8'), 'Retained health evidence');
    assert.ok(healthSection, `${host.id}: retained evidence section`);
    assert.ok(links(guide, healthSection.lines.join('\n')).includes(health));
    assert.ok(contents.has(health));
    assert.equal(metadata.generated.some((path) => /connector|provider/i.test(path)), false);
    assert.deepEqual(metadata.unlinked.filter(({ file }) => file === guide), []);
  }
});

test('the mail route reaches drafts and blocks the nearby send and delivery cases', () => {
  const everyday = 'skills/everyday-tasks/SKILL.md';
  const supporting = section(read(everyday), 'Supporting files').lines.join('\n');
  assert.ok(links(everyday, supporting).includes(messages));
  assert.doesNotMatch(supporting, /Retained health evidence|Registration preview/);

  const connectorSection = section(read(messages), 'Connectors (Claude lane)').lines.join('\n');
  assert.ok(links(messages, connectorSection).includes(guide));
  const mail = section(read(guide), 'Mail and chat').lines.join('\n');
  assert.match(mail, /create-draft or update-draft/);
  assert.match(mail, /Never call a send, reply or forward tool.*exact message and recipient/);
  assert.match(mail, /recipient outside the sink or an unverified sender stops the fixture before delivery/);
  assert.match(mail, /Missing delivery evidence leaves delivery unverified/);
});

test('an unused connector key reaches tooling approval and a collision stops preview', () => {
  const registration = section(read(guide), 'Registration preview and audit').lines.join('\n');
  const authority = 'skills/security-assessment/SKILL.md';
  const target = [...registration.matchAll(LINK_RE)]
    .find((match) => match[1].endsWith('#agent-tooling'));
  assert.ok(target, 'preview links to the tooling approval owner');
  assert.equal(linkRel(root, guide, target[1]), authority);
  assert.ok(collectAnchors(read(authority)).has('agent-tooling'));
  assert.ok(links(guide, registration).includes('hosts/README.md'));
  assert.doesNotMatch(registration, /#installing-packages/);
  assert.match(registration, /unused project-scope.*report the host, project scope and new key/);
  assert.match(registration, /existing user-scope.*stop before handoff or mutation/);
  assert.match(registration, /no matching connector registration procedure, record the gap and stop/);
});

test('registration and provider procedures give explicit outcomes at evidence boundaries', () => {
  const body = read(guide);
  const registration = section(body, 'Registration preview and audit').lines.join('\n');
  assert.match(registration, /credential presence as a boolean, using unknown/);
  assert.match(registration, /name or launcher collision stops that entry/);
  assert.match(registration, /enabled job with no receipt is unverified/);
  const retention = section(body, 'Retained health evidence').lines.join('\n');
  assert.match(retention, /identity, target, operation and configuration scope all match/);
  assert.match(retention, /approved freshness window/);
  assert.match(retention, /no later contradictory observation/);
  assert.match(retention, /Missing or evicted receipts leave coverage unknown/);
  const review = section(body, 'Offline adapter review').lines.join('\n');
  assert.match(review, /absent seam leaves the affected behavior unverified/);
  assert.match(review, /saved model stays bound to its own provider/);
  assert.match(review, /unavailable or malformed capability record/);
  assert.ok(collectAnchors(body).has('offline-adapter-review'));
});

test('registered host parsers classify a connector envelope and leave a nearby name unknown', () => {
  const toolName = 'mcp__fixture__list';
  const cwd = join(root, 'test-fixtures', 'connector-workspace');
  assert.notEqual(cwd, process.cwd());
  const parsers = [
    (name, role) => parseClaude({ hook_event_name: 'PostToolUse', tool_name: name, agent_id: role, cwd }),
    (name, role) => parseCodex({ hook_event_name: 'PostToolUse', tool_name: name, agent_id: role, cwd }),
    (name, role) => parseAntigravity({ hookEventName: 'PostToolUse', toolCall: { name }, agentId: role, cwd }),
  ];
  for (const parse of parsers) {
    for (const role of [undefined, 'assigned-leaf']) {
      const observed = parse(toolName, role);
      assert.equal(observed.event, 'post_tool');
      assert.equal(observed.tool, 'mcp');
      assert.equal(observed.isLeaf, Boolean(role));
      assert.equal(observed.cwd, cwd);
      assert.equal(observed.command, undefined);
      assert.equal(parse('fixture__mcp__list', role).tool, undefined);
    }
  }
});

test('the connector procedure separates operation results that share a host envelope', () => {
  const operation = { hook_event_name: 'PostToolUse', tool_name: 'mcp__fixture__read' };
  const maintenance = { status: 'maintenance' };
  const wrongRecord = { status: 'ok', id: 'other-record' };
  const envelope = parseCodex(operation);
  assert.equal(envelope.event, 'post_tool');
  assert.equal(envelope.tool, 'mcp');
  assert.deepEqual(parseCodex({ ...operation, tool_response: maintenance }), envelope);
  assert.deepEqual(parseCodex({ ...operation, tool_response: wrongRecord }), envelope);

  const checks = section(read(guide), 'Operation results and unknown writes');
  assert.ok(checks, 'review requires a distinct operation result check');
  const evidence = checks.lines.join('\n');
  assert.match(evidence, /maintenance response[^|\n]*\| Operation unavailable/);
  assert.match(evidence, /wrong record ID[^|\n]*\| Field mismatch/);
  assert.match(evidence, /invalid response shape[^|\n]*\| Schema mismatch/);
  assert.match(evidence, /timed-out write[^|\n]*\| Outcome unknown[^|\n]*\| Read back[^|\n]*before considering a retry/);
  assert.match(evidence, /redacted correlation label/);
  assert.match(evidence, /Absence of a receipt leaves the outcome unknown/);
});

test('retained evidence storage loses an expired receipt while a newer failure remains readable', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'doctrine-connection-'));
  const now = Date.now();
  const weekMs = 7 * 24 * 60 * 60 * 1000;
  const store = openStore({ file: join(folder, 'fixture.sqlite') });
  t.after(() => {
    store.close();
    rmSync(folder, { recursive: true, force: true });
  });
  const successId = 'a'.repeat(64);
  const failureId = 'b'.repeat(64);
  const success = 'fixture workspace, list, completed';
  const failure = 'fixture workspace, list, rate limited';
  const source = (id, time, text) => ({
    id, time, tool: 'stdin', bytes: Buffer.byteLength(text),
    chunks: [{ part: 0, start: 1, end: 1, text }],
  });

  t.mock.method(Date, 'now', () => now);
  assert.equal(store.put(source(successId, now - weekMs + 1000, success)), true);
  assert.equal(store.put(source(failureId, now, failure)), true);
  assert.equal(store.read(successId, 0)?.text, success);
  Date.now.mock.mockImplementation(() => now + 2000);
  assert.equal(store.read(successId, 0), null);
  assert.equal(store.read(failureId, 0)?.text, failure);
  assert.deepEqual(store.list().map(({ id }) => id), [failureId]);
});
