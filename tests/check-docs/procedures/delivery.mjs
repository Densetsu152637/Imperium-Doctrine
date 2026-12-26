import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { test } from 'node:test';
import { sha256 } from '../../../scripts/hosts/lib/pack.mjs';

const read = (path) => readFileSync(new URL(path, new URL('../../../', import.meta.url)), 'utf8');
const leafPath = 'workflows/AGENTS.leaf.md';
const sharedSkill = 'skills/everyday-tasks/SKILL.md';
const guidePath = 'skills/everyday-tasks/messages.md';
const guide = read(guidePath);
const packet = guide.split('## Destination packet')[1]?.split('## Approval and readback')[0] ?? '';
const readback = guide.split('## Approval and readback')[1]?.split('## Connectors')[0] ?? '';

function messageGuideFrom(role, readFile = read) {
  const entrance = readFile(`workflows/AGENTS.${role}.md`);
  const usesLeafIndex = role === 'leaf' || /^Shared owners: .*\(AGENTS\.leaf\.md#leaf-index\)/m.test(entrance);
  const leafIndex = usesLeafIndex ? readFile(leafPath).split('## Leaf index')[1] : '';
  if (!/^\| Non-code personal work[^|]*\| `doctrine:everyday-tasks`/m.test(leafIndex ?? '')) return null;
  const target = /^\| \[Messages\]\(([^)]+)\) \| Drafting an email, chat message/m.exec(readFile(sharedSkill))?.[1];
  return target ? posix.join(posix.dirname(sharedSkill), target) : null;
}

test('root and leaf reach the private packet for a library channel announcement', () => {
  assert.equal(messageGuideFrom('root'), guidePath);
  assert.equal(messageGuideFrom('leaf'), guidePath);
  assert.match(guide, /Load when:.*channel publication packet/);
  assert.match(packet, /Keep one private review packet with one entry per destination/);
  const withoutMessages = (path) => path === sharedSkill ? read(path).replace(/^\| \[Messages\].*$/m, '') : read(path);
  assert.equal(messageGuideFrom('root', withoutMessages), null);
  assert.equal(messageGuideFrom('leaf', withoutMessages), null);
});

test('a package release uses the operations owner instead of the messages procedure', () => {
  assert.match(read(leafPath), /^\| [^|]*releases[^|]*\| `doctrine:operations`/m);
  assert.match(read('workflows/AGENTS.root.md'), /^Shared owners: .*\(AGENTS\.leaf\.md#leaf-index\)/m);
  assert.match(packet, /\[release procedure\]\(\.\.\/operations\/release\.md#release\) for package releases/);
});

test('staged attachment identity catches swapped bytes under unchanged names', (context) => {
  const folder = mkdtempSync(join(tmpdir(), 'doctrine-delivery-'));
  context.after(() => rmSync(folder, { recursive: true, force: true }));
  const paths = [join(folder, 'announcement.txt'), join(folder, 'captions.txt')];
  const bytes = ['Library opens at noon.\n', 'Library opens at noon. [End of clip]\n'];
  const approved = bytes.map((text) => sha256(Buffer.from(text)));
  paths.forEach((path, index) => writeFileSync(path, bytes[index]));
  const staged = () => paths.map((path) => sha256(readFileSync(path)));
  assert.deepEqual(staged(), approved);
  paths.forEach((path, index) => writeFileSync(path, bytes[1 - index]));
  assert.deepEqual(staged().toSorted(), approved.toSorted(), 'the digest set cannot show which file changed');
  assert.notDeepEqual(staged(), approved, 'readback by attachment role rejects the swap');
  assert.match(packet, /SHA-256 digest of its bytes/);
  assert.match(packet, /Recompute the digests from the staged attachments.*compare by attachment role/);
});

test('private preview observations differ on revision, channel, audience and visibility', () => {
  const intended = { revision: 'r2', channel: 'reading-room', audience: 'staff', visibility: 'private' };
  const preview = JSON.parse('{"revision":"r2","channel":"reading-room","audience":"staff","visibility":"private"}');
  assert.deepEqual(preview, intended);
  const variations = { revision: 'r1', channel: 'events', audience: 'members', visibility: 'public' };
  Object.entries(variations).forEach(([field, value]) => {
    assert.notDeepEqual({ ...preview, [field]: value }, intended, field);
  });
  assert.match(packet, /same draft revision and attachment digests, channel, audience and visibility/);
  assert.match(packet, /stale or missing required preview, wrong audience or wrong visibility holds draft readiness/);
  assert.match(packet, /draft readiness, publication and observed audience access as separate verdicts/);
});

test('a matching draft and a receipt ID alone leave publication and audience access unresolved', () => {
  const expected = { id: 'post-1', account: 'library', destination: 'reading-room', revision: 'r2' };
  const timeout = { id: 'post-1', lookup: 'timeout' };
  const ambiguous = { id: 'post-1', lookup: 'multiple matches' };
  const wrongDestination = { ...expected, destination: 'public-announcements' };
  const matchingObservation = JSON.parse(
    '{"id":"post-1","account":"library","destination":"reading-room","revision":"r2"}',
  );
  assert.equal(timeout.id, expected.id);
  assert.notDeepEqual(timeout, expected);
  assert.notDeepEqual(ambiguous, expected);
  assert.notDeepEqual(wrongDestination, expected);
  assert.deepEqual(matchingObservation, expected);
  assert.equal(Object.hasOwn(matchingObservation, 'audienceAccess'), false);
  assert.match(readback, /exact destination and requested action.*attachment digests, audience and visibility/);
  assert.match(readback, /If any bound item changes/);
  assert.match(readback, /packet revision, destination and any returned ID/);
  assert.match(readback, /Compare authorized readback with the exact account, destination, content and attachment revisions/);
  assert.match(readback, /A timeout, failed lookup or ambiguous receipt leaves the result unresolved/);
  assert.match(readback, /Hold any retry until readback establishes the outcome/);
  assert.match(readback, /If readback confirms absence, check whether the approval covers another attempt/);
});

test('a supplied draft keeps rights, thread identity and campaign facts within review scope', () => {
  assert.match(packet, /verify the connector, account and thread ID by an authorized read or supplied evidence/);
  assert.match(packet, /If access fails or the target is ambiguous, mark the destination unverified/);
  assert.match(packet, /factual claims against the same approved source/);
  assert.match(packet, /suggested dates in an unscheduled calendar.*outcome measure for each channel/);
  assert.match(packet, /rank candidates from authorized evidence by relevance to the user's goal, tie strength and recency/);
  assert.match(packet, /Hold affected entries with unresolved rights/);
});
