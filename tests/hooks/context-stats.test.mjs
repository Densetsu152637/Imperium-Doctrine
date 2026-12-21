import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const REDUCER = fileURLToPath(new URL('../../scripts/context/reduce.mjs', import.meta.url));
const SCOPE_FLAGS = ['--host', 'codex', '--session', 'fixture-session'];

function reduce(input, flags = SCOPE_FLAGS) {
  const result = spawnSync(process.execPath, [REDUCER, ...flags], {
    input,
    encoding: 'utf8',
    env: { ...process.env, DOCTRINE_CONTEXT: 'off', CLAUDE_PLUGIN_OPTION_TRIMCHARS: '' },
  });
  assert.ifError(result.error);
  return result;
}

test('stdin reducer preserves small UTF-8 text exactly', () => {
  const input = '\uFEFFfirst line\r\nsecond line 🌔';
  const { status, stdout, stderr } = reduce(input);
  assert.equal(status, 0);
  assert.equal(stdout, input);
  assert.match(stderr, /not indexed/i);
});

test('stdin reducer rejects extra arguments without printing stdin', () => {
  const { status, stdout, stderr } = reduce('fixture', [...SCOPE_FLAGS, 'extra']);
  assert.equal(status, 2);
  assert.equal(stdout, '');
  assert.match(stderr, /Usage:/);
});

test('stdin reducer rejects malformed UTF-8 and binary controls', () => {
  for (const input of [Buffer.from([0xff]), Buffer.from([0x00])]) {
    const { status, stdout, stderr } = reduce(input);
    assert.equal(status, 1);
    assert.equal(stdout, '');
    assert.match(stderr, /not indexed/i);
  }
});

test('stdin reducer discloses when large text was not captured without echoing it', () => {
  const { status, stdout, stderr } = reduce('fixture '.repeat(2000));
  assert.equal(status, 1);
  assert.equal(stdout, '');
  assert.match(stderr, /not indexed/i);
  assert.doesNotMatch(stderr, /fixture/);
});

test('stdin reducer rejects input above its byte ceiling', () => {
  const { status, stdout, stderr } = reduce(Buffer.alloc(4 * 1024 * 1024 + 1, 'a'));
  assert.equal(status, 1);
  assert.equal(stdout, '');
  assert.match(stderr, /4 MiB limit/);
});
