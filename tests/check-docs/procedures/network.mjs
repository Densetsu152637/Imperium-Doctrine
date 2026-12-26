import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const readDoc = (path) => readFileSync(new URL('../../../' + path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const guide = readDoc('skills/operations/infrastructure.md');

function section(heading) {
  const start = guide.indexOf(heading + '\n');
  assert.notEqual(start, -1, heading);
  const body = guide.slice(start + heading.length + 1);
  return body.split(/\n#{1,3} /, 1)[0];
}

function workedCase(prefix) {
  const row = section('### Worked evidence reviews').split('\n').find((line) => line.startsWith('| ' + prefix));
  assert.ok(row, prefix);
  const [, evidence, decision] = row.split('|').map((cell) => cell.trim());
  return [evidence, decision];
}

test('network evidence keeps debugging and architecture as the companion owners', () => {
  const network = section('## Network operations from supplied evidence');
  assert.match(network, /DNS, addressing, routing or service reachability/);
  assert.match(network, /\.\.\/debugging\/SKILL\.md#investigation/);
  assert.match(network, /\.\.\/architecture\/SKILL\.md#review-and-handoff/);
  assert.match(network, /\[configuration review\]\(#review-a-proposed-configuration-change\) for supplied router or switch configuration/);
  assert.match(network, /Supplied records only/);
  assert.match(guide, /^# Infrastructure as code$/m);
  assert.match(guide, /Destructive-diff gate/);
});

test('network diagnosis orders evidence from link to service and keeps absent evidence open', () => {
  const diagnosis = section('### Diagnose a supplied incident');
  const order = [...diagnosis.matchAll(/^\d+\. \*\*([^*]+)\*\*/gm)].map(([, label]) => label);
  assert.deepEqual(order, ['Link', 'Addressing', 'Routing', 'Name resolution', 'Policy and service']);
  assert.match(diagnosis, /same device, interface and counter epoch/);
  assert.match(diagnosis, /current route for the affected prefix/);
  assert.match(diagnosis, /Established session only confirms the adjacency/);
  assert.match(diagnosis, /skipped, timed out or unauthorized/);
  assert.match(diagnosis, /conflicting scope.*unknown/);
});

test('synthetic DNS and link traces distinguish an evidenced fault from stale or incomplete inputs', () => {
  const cases = section('### Worked evidence reviews');
  const [dnsEvidence, dnsDecision] = workedCase('A client on the office segment');
  assert.match(dnsEvidence, /same resolver.*NXDOMAIN/i);
  assert.match(dnsDecision, /^The first evidenced failure is name resolution\./);
  assert.match(dnsDecision, /local record registration/);
  assert.match(cases, /other segment.*client segment.*unknown/i);
  const counter = /(\d+) to (\d+) receive errors over (\d+) seconds.*\+(\d+) receive errors/.exec(cases);
  assert.ok(counter, 'the link example publishes the interval and delta');
  const [, before, after, interval, delta] = counter.map(Number);
  assert.equal(after - before, delta);
  assert.equal(interval, 60);
  assert.match(cases, /earlier boot.*invalid delta.*link state unknown/i);
  assert.match(cases, /Established.*affected prefix unavailable.*reachability unknown/i);
});

test('network design and offline configuration review keep explicit scope and recovery criteria', () => {
  const design = section('### Review a proposed network design');
  assert.match(design, /DHCP authority.*local name owner.*fallback resolver/);
  assert.match(design, /source zone, destination zone, service and expected allow or deny/);
  assert.match(design, /peer revocation.*local recovery/);
  assert.match(design, /ordered stage.*check.*restore/);
  assert.match(design, /missing evidence.*pending/);
  const configuration = section('### Review a proposed configuration change');
  assert.match(configuration, /device identity.*declared role.*revision.*change window/);
  assert.match(configuration, /overlapping prefixes.*stale references.*management path/);
  assert.match(configuration, /approved management path.*recovery path/);
  assert.match(configuration, /persistence follow the existing approval authority.*post-change evidence before saving/);
  const cases = section('### Worked evidence reviews');
  assert.match(cases, /overlap.*undefined zone.*management recovery unknown.*withhold/i);
});

test('an evidenced NXDOMAIN leaves an earlier unobserved link unknown', () => {
  const [evidence, decision] = workedCase('The office client trace has the same NXDOMAIN');
  assert.match(evidence, /same NXDOMAIN.*link snapshot predates the failure/i);
  assert.match(decision, /Name resolution is an evidenced fault\./);
  assert.match(decision, /Link remains unknown/);
  assert.match(decision, /ordering of faults is provisional/);
});

test('a design stage needs client checks and a restore criterion before review readiness', () => {
  const [evidence, decision] = workedCase('The two-zone design');
  assert.match(evidence, /stage owner.*approved window.*management recovery record/i);
  assert.match(evidence, /rehearsal.*expected local answer.*allowed service.*denied guest-to-management flow/i);
  assert.match(evidence, /restore if either the client checks or management access fails/i);
  assert.match(decision, /^Mark the design review-ready\./);
  assert.match(decision, /rollout approval remains pending/i);

  const [incomplete, hold] = workedCase('The same stage packet');
  assert.match(incomplete, /same stage packet.*no restore criterion/i);
  assert.match(hold, /^Keep design readiness pending\./);
  assert.match(hold, /change owner.*restore criterion/i);
});

test('the resolver signal has a stated decision boundary and freshness check', () => {
  const design = section('### Review a proposed network design');
  assert.match(design, /at least three resolver failures per minute for two consecutive minutes/);
  assert.match(design, /resolver owner.*export.*unverified/);
});
