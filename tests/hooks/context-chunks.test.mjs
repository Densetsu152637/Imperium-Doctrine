import assert from 'node:assert/strict';
import test from 'node:test';
import { chunkText, excerpt } from '../../scripts/context/chunks.mjs';

test('chunkText returns an exact partition and line locators', () => {
  const source = 'alpha\nbeta\n\nlast';
  const chunks = chunkText(source);

  assert.equal(chunks.map(({ text }) => text).join(''), source);
  assert.deepEqual(chunks.map(({ part, start, end }) => ({ part, start, end })), [
    { part: 0, start: 1, end: 4 },
  ]);
});

test('chunkText keeps fitting lines together and bounds oversized Unicode lines', () => {
  const longLine = `${'😀'.repeat(700)}\n`;
  const source = `short line\n${longLine}tail`;
  const chunks = chunkText(source);

  assert.equal(chunks.map(({ text }) => text).join(''), source);
  assert.ok(chunks.every(({ text }) => Buffer.byteLength(text, 'utf8') <= 2400));
  assert.equal(chunks[0].text, 'short line\n');
  assert.ok(chunks.slice(1, -1).every(({ start, end }) => start === 2 && end === 2));
  assert.equal(chunks.at(-1).text, 'tail');
  assert.equal(chunks.at(-1).start, 3);
});

test('chunkText handles empty input and exact byte boundaries', () => {
  assert.deepEqual(chunkText(''), []);
  const source = `${'a'.repeat(2400)}\nx`;
  const chunks = chunkText(source);
  assert.equal(chunks[0].text, 'a'.repeat(2400));
  assert.equal(chunks.map(({ text }) => text).join(''), source);
  assert.ok(chunks.every(({ text }) => Buffer.byteLength(text, 'utf8') <= 2400));
});

test('chunkText keeps an identifier whole when a nearby token boundary fits', () => {
  const identifier = 'checkpointHydrator';
  const source = `${'x'.repeat(2395)} ${identifier}`;
  const chunks = chunkText(source);

  assert.equal(chunks.map(({ text }) => text).join(''), source);
  assert.deepEqual(chunks.map(({ text }) => text), [
    `${'x'.repeat(2395)} `,
    identifier,
  ]);
  assert.deepEqual(chunks.map(({ part, start, end }) => ({ part, start, end })), [
    { part: 0, start: 1, end: 1 },
    { part: 1, start: 1, end: 1 },
  ]);
});

test('excerpt preserves small inputs and bounds larger excerpts by UTF-8 bytes', () => {
  assert.equal(excerpt('small', 20), 'small');
  const source = `${'α'.repeat(100)}${'🧭'.repeat(100)}`;
  const result = excerpt(source, 45);

  assert.ok(Buffer.byteLength(result, 'utf8') <= 45);
  assert.ok(result.includes('... omitted ...'));
  assert.ok(result.startsWith('α'));
  assert.ok(result.endsWith('🧭'));
});

test('excerpt handles limits shorter than its marker without splitting code points', () => {
  const result = excerpt('long source', 3);
  assert.ok(Buffer.byteLength(result, 'utf8') <= 3);
  assert.equal([...result].length, result.length);
});
