// Content contract for root's request queue: one owner states the rule, and the ledger and check-in guides point to it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const queue = read('workflows/AGENTS.root.md').split('\n## Request queue\n')[1]?.split('\n## ')[0] ?? '';
const step = (name) => queue.split('\n').find((l) => l.includes(`**${name}.**`)) ?? '';

test('request queue: the hooks record, and an automated prompt never limits an owner request', () => {
  assert.match(queue, /hooks record each owner message as an item/);
  assert.match(queue, /Without such a hook, `add` each request yourself/);
  assert.match(step('Intake'), /to its end\. `split` an item that holds several requests/);
  assert.match(step('Intake'), /inside or beside an automated prompt stays one; that prompt's limits .* never apply to it/);
});

test('request queue: dispatched items stay open, and no state is given only to end a turn', () => {
  assert.match(step('Order'), /^2\. \*\*Order\.\*\* Owner requests, due and overdue ones first, then what blocks others/);
  assert.match(step('Loop'), /Dispatched is not done: `wait` on the agent, event or owner, and take the next step when it lands/);
  assert.match(step('Loop'), /When a message interrupts, first note the current item's next step/);
  assert.match(step('End of turn'), /its true state, never one only to end the turn/);
  assert.match(step('Closing'), /Close only on a seen result or the owner's word, never as work starts\. After compaction or resume, read `list` and the ledger board first; never claim a live session's items/);
});

test('request queue: the rule and the hook guide name commands that exist', async () => {
  const { queueCommand } = await import('../../scripts/ledger/queue/commands.mjs');
  const usage = queueCommand(['help', 'x'], { env: { CLAUDE_CODE_SESSION_ID: 'none', DOCTRINE_DATA_DIR: 'unused' } }).error;
  const named = [...queue.matchAll(/`(\w+)`/g)].map((m) => m[1]);
  assert.ok(named.length >= 7);
  for (const name of [...named, 'claim']) {
    assert.match(usage, new RegExp(`^  ${name} `, 'm'), name);
    assert.match(read('hooks/request-queue.md'), new RegExp(`\\| \`${name} `), name);
  }
});

test('request queue: the ledger and check-in guides link the rule, and recovery reads the ledger first', () => {
  const link = 'workflows/AGENTS.root.md#request-queue';
  const recovery = read('skills/recovery/SKILL.md');
  assert.ok(recovery.includes(link));
  assert.match(recovery, /On recovery, read the work ledger, then the checkpoint file/);
  assert.match(recovery, /An item is abandoned when this host's session list shows its session ended or archived \(compare IDs without a `local_` prefix\)/);
  assert.match(recovery, /missing from that list counts only if a record shows it belonged to this host/);
  assert.match(recovery, /only after 7 days without a ledger update\. Never claim a live session's item/);
  const prompts = read('skills/pursue/check-in.md').split('\n## Scheduled check-in prompts\n')[1]?.split('\n## ')[0] ?? '';
  assert.ok(prompts.includes(link));
  assert.match(prompts, /For this check-in's status only: one line if nothing changed/);
});
