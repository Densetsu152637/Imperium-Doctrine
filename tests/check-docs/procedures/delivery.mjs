import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { sha256 } from '../../../scripts/hosts/lib/pack.mjs';

const read = (path) => readFileSync(new URL(path, new URL('../../../', import.meta.url)), 'utf8');
const leafPath = 'workflows/AGENTS.leaf.md';
const sharedSkill = 'skills/everyday-tasks/SKILL.md';
const guidePath = 'skills/everyday-tasks/messages.md';
const guide = read(guidePath);
const packetGuide = guide.split('## Destination packet')[1]?.split('## Approval and readback')[0] ?? '';
const readback = guide.split('## Approval and readback')[1]?.split('## Connectors')[0] ?? '';
const packetCue = 'preparing a channel publication packet';
const receiptCue = 'reconciling an uncertain delivery';
const ordinaryCue = 'drafting an email';

function messageGuideFrom(role, cue, readFile = read) {
  const entrance = readFile(`workflows/AGENTS.${role}.md`);
  const usesLeafIndex = role === 'leaf' || /^Shared owners: .*\(AGENTS\.leaf\.md#leaf-index\)/m.test(entrance);
  const leafIndex = usesLeafIndex ? readFile(leafPath).split('## Leaf index')[1] : '';
  if (!/^\| Non-code personal work[^|]*\| `doctrine:everyday-tasks`/m.test(leafIndex ?? '')) return null;
  const row = /^\| \[Messages\]\(([^)]+)\) \| ([^|]+)\|/m.exec(readFile(sharedSkill));
  return row?.[2].toLowerCase().includes(cue) ? posix.join(posix.dirname(sharedSkill), row[1]) : null;
}

test('both roles select Messages for ordinary drafting, a library channel packet and uncertain delivery', () => {
  for (const role of ['root', 'leaf']) {
    for (const cue of [ordinaryCue, packetCue, receiptCue]) {
      assert.equal(messageGuideFrom(role, cue), guidePath, `${role}: ${cue}`);
    }
    for (const omitted of [packetCue, receiptCue]) {
      const withoutCue = (path) => path === sharedSkill ? read(path).replace(omitted, '') : read(path);
      assert.equal(messageGuideFrom(role, omitted, withoutCue), null);
      const retainedCue = omitted === packetCue ? receiptCue : packetCue;
      assert.equal(messageGuideFrom(role, retainedCue, withoutCue), guidePath);
      assert.equal(messageGuideFrom(role, ordinaryCue, withoutCue), guidePath);
    }
  }
  assert.match(guide, /Load when:.*channel publication packet.*reconciling an uncertain delivery/);
});

test('a package release uses the operations owner', () => {
  assert.match(read(leafPath), /^\| [^|]*releases[^|]*\| `doctrine:operations`/m);
  assert.match(read('workflows/AGENTS.root.md'), /^Shared owners: .*\(AGENTS\.leaf\.md#leaf-index\)/m);
  assert.match(packetGuide, /\[release procedure\]\(\.\.\/operations\/release\.md#release\) for package releases/);
});

const files = [
  { role: 'announcement', name: 'announcement.txt', text: 'Library opens at noon.\n' },
  { role: 'captions', name: 'captions.txt', text: 'Library opens at noon. [End of clip]\n' },
];

function stagedAttachments(folder) {
  return files.map(({ role, name }) => ({ role, name, digest: sha256(readFileSync(join(folder, name))) }));
}

// The agent walkthrough compares evidence to the approved fields. This helper only names differences.
function differences(approved, observation) {
  return Object.keys(approved).filter((field) => !isDeepStrictEqual(approved[field], observation?.[field]));
}

function varyAttachment(attachments, changes) {
  return [{ ...attachments[0], ...changes }, attachments[1]];
}

const receipt = {
  id: 'post-2', revision: 'r2', account: 'library', channel: 'reading-room',
  destination: 'staff-bulletin', audience: 'group:staff', visibility: 'private',
  copy: 'Library opens at noon.',
  attachments: [
    { role: 'announcement', name: 'announcement.txt', digest: 'b6c065355aaf17d15b9e5652538514087032c404a55f5d11ca4d3f0f64d04532' },
    { role: 'captions', name: 'captions.txt', digest: 'bf2dd64790d097609cdca92339d49c753dce1e744c3fb0ffe39e21be05a5f0b1' },
  ],
};

const preview = {
  revision: 'r2', account: 'library', channel: 'reading-room', destination: 'staff-bulletin',
  audience: 'group:staff', visibility: 'private', copy: 'Library opens at noon.',
  attachments: [
    { role: 'announcement', name: 'announcement.txt', digest: 'b6c065355aaf17d15b9e5652538514087032c404a55f5d11ca4d3f0f64d04532' },
    { role: 'captions', name: 'captions.txt', digest: 'bf2dd64790d097609cdca92339d49c753dce1e744c3fb0ffe39e21be05a5f0b1' },
  ],
  locator: 'sandbox:reading-room/r2', observedAt: '2026-02-02T12:00:00Z',
};

function offlinePacket(folder) {
  files.forEach(({ name, text }) => writeFileSync(join(folder, name), text));
  const approved = {
    revision: 'r2', account: 'library', channel: 'reading-room', destination: 'staff-bulletin',
    audience: 'group:staff', visibility: 'private', copy: 'Library opens at noon.',
    attachments: stagedAttachments(folder),
  };
  const packet = {
    approved, preview, attempt: { returnedId: 'post-2' }, receipt,
    // A separate access observation has not been supplied for group:staff.
  };
  const path = join(folder, 'review-packet.json');
  writeFileSync(path, JSON.stringify(packet));
  return JSON.parse(readFileSync(path, 'utf8'));
}

function checkPreview(folder, { approved, preview: observed }) {
  assert.deepEqual(differences(approved, observed), []);
  assert.equal(observed.locator, 'sandbox:reading-room/r2');
  assert.equal(observed.observedAt, '2026-02-02T12:00:00Z');
  const fields = {
    revision: 'r1', channel: 'events', audience: 'group:members', visibility: 'public',
    attachments: varyAttachment(observed.attachments, { role: 'unrelated' }),
  };
  for (const [field, value] of Object.entries(fields)) {
    assert.deepEqual(differences(approved, { ...observed, [field]: value }), [field]);
  }
  const swapped = files.toReversed();
  files.forEach(({ name }, index) => writeFileSync(join(folder, name), swapped[index].text));
  const staged = stagedAttachments(folder);
  assert.deepEqual(staged.map(({ name }) => name), approved.attachments.map(({ name }) => name));
  assert.deepEqual(staged.map(({ digest }) => digest).toSorted(), approved.attachments.map(({ digest }) => digest).toSorted());
  assert.deepEqual(differences(approved, { ...approved, attachments: staged }), ['attachments']);
  assert.deepEqual(differences(approved, { ...observed, attachments: staged }), ['attachments']);
  assert.ok(differences(approved, undefined).includes('revision'));
  files.forEach(({ name, text }) => writeFileSync(join(folder, name), text));
}

function checkReceipt({ approved, attempt, receipt: observed, audienceAccess }) {
  const expected = { id: attempt.returnedId, ...approved };
  assert.deepEqual(differences(expected, observed), []);
  assert.equal(audienceAccess, undefined);
  const fields = {
    id: 'post-1', revision: 'r1', account: 'sister-library', channel: 'events',
    destination: 'members-bulletin', audience: 'group:members', visibility: 'public', copy: 'Library opens at ten.',
    attachments: varyAttachment(observed.attachments, { digest: observed.attachments[1].digest }),
  };
  for (const [field, value] of Object.entries(fields)) {
    assert.deepEqual(differences(expected, { ...observed, [field]: value }), [field]);
  }
  for (const inconclusive of [undefined, { id: 'post-2', outcome: 'timeout' }, { id: 'post-2', outcome: 'ambiguous' }]) {
    assert.ok(differences(expected, inconclusive).includes('revision'));
    assert.ok(differences(expected, inconclusive).includes('attachments'));
  }
}

test('private packet compares exact files, preview and receipt, and holds readiness or retry on evidence gaps', (context) => {
  const folder = mkdtempSync(join(tmpdir(), 'doctrine-delivery-'));
  context.after(() => rmSync(folder, { recursive: true, force: true }));
  const packet = offlinePacket(folder);
  checkPreview(folder, packet);
  checkReceipt(packet);

  assert.match(packetGuide, /SHA-256 digest of its bytes/);
  assert.match(packetGuide, /Recompute the digests from the staged attachments.*compare by attachment role/);
  assert.match(packetGuide, /same draft revision and attachment digests, channel, audience and visibility/);
  assert.match(packetGuide, /swapped or unrelated attachment, stale or missing required preview, wrong channel, audience or visibility holds draft readiness/);
  assert.match(packetGuide, /readiness, publication and observed audience access as separate verdicts/);
  assert.match(readback, /Compare any returned ID.*exact revision, account, channel, destination, audience, visibility, final copy and attachment digests/);
  assert.match(readback, /Missing, mismatched or inconclusive readback leaves the attempt unresolved and holds any retry/);
  assert.match(readback, /If the same publication is observed at a different visibility, record the publication and the mismatch.*Hold delivery acceptance and retry/);
  assert.match(readback, /If authoritative readback proves the attempt did not publish, record that absence and check whether the approval covers another attempt/);
});

test('packet preparation checks exact approval, rights, thread identity and campaign facts', () => {
  assert.match(readback, /exact destination and requested action.*attachment digests, audience and visibility/);
  assert.match(readback, /If any bound item changes/);
  assert.match(packetGuide, /verify the connector, account and thread ID by an authorized read or supplied evidence/);
  assert.match(packetGuide, /If access fails or the target is ambiguous, mark the destination unverified/);
  assert.match(packetGuide, /factual claims against the same approved source/);
  assert.match(packetGuide, /suggested dates in an unscheduled calendar.*outcome measure for each channel/);
  assert.match(packetGuide, /rank candidates from authorized evidence by relevance to the user's goal, tie strength and recency/);
  assert.match(packetGuide, /Hold affected entries with unresolved rights/);
});
