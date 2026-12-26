import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { readHookInput } from '../../scripts/hooks/lib/hook-io.mjs';

const input = '{"tool_name":"Bash","label":"é"}';

function retired(stream) {
  for (const event of ['data', 'end', 'error', 'close']) {
    assert.equal(stream.listenerCount(event), 0, event);
  }
  assert.equal(stream.isPaused(), true);
}

test('hook reader completes at EOF and retains split UTF-8 bytes', async () => {
  const stream = new PassThrough();
  const result = readHookInput(stream);
  const bytes = Buffer.from(input);
  const split = bytes.indexOf(0xc3) + 1;
  stream.write(bytes.subarray(0, split));
  stream.end(bytes.subarray(split));
  assert.deepEqual(await result, { status: 'complete', text: input });
  retired(stream);
});

test('a held-open pipe completes on idle only if it contains a whole JSON object', async () => {
  for (const value of [input, input.slice(0, -1), '[]']) {
    const stream = new PassThrough();
    const result = readHookInput(stream, { idleMs: 20, timeoutMs: 1000 });
    stream.write(value);
    const read = await result;
    if (value === input) {
      assert.deepEqual(read, { status: 'complete', text: input, input: JSON.parse(input) });
    } else {
      assert.deepEqual(read, { status: 'idle-timeout' });
    }
    retired(stream);
    stream.destroy();
  }
});

test('hook reader total deadline can win even with a complete object waiting for idle', async () => {
  const stream = new PassThrough();
  const result = readHookInput(stream, { timeoutMs: 20, idleMs: 1000 });
  stream.write(input);
  assert.deepEqual(await result, { status: 'timeout' });
  retired(stream);
  stream.destroy();
});

test('hook reader discards even complete JSON on transport interruption', async () => {
  for (const error of [undefined, new Error('fixture I/O failure')]) {
    const stream = new PassThrough();
    const result = readHookInput(stream);
    stream.write(input);
    stream.destroy(error);
    assert.deepEqual(await result, { status: 'interrupted' });
    retired(stream);
  }
});

test('hook reader caps bytes independently of command size and retires on overflow before EOF', async () => {
  const maxBytes = 8 * 1024 * 1024;
  const stream = new PassThrough();
  const result = readHookInput(stream);
  stream.write(Buffer.alloc(maxBytes, 0x20));
  stream.write(Buffer.from('é'));
  assert.deepEqual(await result, { status: 'oversized' });
  retired(stream);
  stream.destroy();

  const exact = new PassThrough();
  const exactResult = readHookInput(exact);
  exact.end(Buffer.alloc(maxBytes, 0x20));
  const completed = await exactResult;
  assert.equal(completed.status, 'complete');
  assert.equal(Buffer.byteLength(completed.text), maxBytes);
  retired(exact);
});
