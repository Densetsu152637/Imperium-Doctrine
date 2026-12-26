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

test('network evidence keeps debugging and architecture as the companion owners', () => {
  const network = section('## Network operations from supplied evidence');
  assert.match(network, /DNS, addressing, routing or service reachability/);
  assert.match(network, /\.\.\/debugging\/SKILL\.md#investigation/);
  assert.match(network, /\.\.\/architecture\/SKILL\.md#review-and-handoff/);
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
  assert.match(cases, /same resolver.*NXDOMAIN.*local record registration/i);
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
  assert.match(cases, /management recovery record.*review-ready/i);
  assert.match(cases, /overlap.*undefined zone.*management recovery unknown.*withhold/i);
});
