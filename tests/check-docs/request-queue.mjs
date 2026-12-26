// Content contract for root's request queue: one owner states the rule, and the ledger and check-in guides point to it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const queue = read('workflows/AGENTS.root.md').split('\n## Request queue\n')[1]?.split('\n## ')[0] ?? '';
const step = (name) => queue.split('\n').find((l) => l.includes(`**${name}.**`)) ?? '';

test('request queue: every request is recorded before any is worked on, also beside an automated prompt', () => {
  assert.match(step('Intake'), /to its end\. Record every separate request as its own item before working on any/);
  assert.match(step('Intake'), /inside or beside an automated prompt is an owner request/);
});

test('request queue: dispatched items stay open, and the turn ends only on a read queue', () => {
  assert.match(step('Order'), /^2\. \*\*Order\.\*\* Owner requests, then what blocks others/);
  assert.match(step('Loop'), /Dispatched is not done/);
  assert.match(step('Interruption'), /Record the new message, then finish or park the current item/);
  assert.match(step('End of turn'), /Read the queue\. End only if/);
  assert.match(step('Closing'), /evidence or the owner's word\. After compaction or resume, rebuild from the queue/);
});

test('request queue: the ledger and check-in guides link the rule, and recovery reads the ledger first', () => {
  const link = 'workflows/AGENTS.root.md#request-queue';
  const recovery = read('skills/recovery/SKILL.md');
  assert.ok(recovery.includes(link));
  assert.match(recovery, /On recovery, read the work ledger, then the checkpoint file/);
  const prompts = read('skills/pursue/check-in.md').split('\n## Scheduled check-in prompts\n')[1]?.split('\n## ')[0] ?? '';
  assert.ok(prompts.includes(link));
  assert.match(prompts, /For this check-in's status only: one line if nothing changed/);
});
