// The Ratio parity inputs: generated prompt text and fixtures are current. `ratio test` does the comparison itself.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ratioBlock, scriptBlock, stale, withBlock } from '../../scripts/orchestrations/parity.mjs'

test('the shared prompt text and the parity fixtures are current', async () => {
  assert.deepEqual((await stale()).map(({ path }) => path), [])
})

test('one template gives both languages, with their own escapes', () => {
  const prompts = { judge: 'Say "{word}" {x}\n`${`' }
  assert.equal(scriptBlock(prompts), 'const PROMPTS = {\n  judge: (v) => `Say "${v.word}" ${v.x}\\n\\`\\${\\``,\n}')
  assert.equal(ratioBlock(prompts), 'fn judge_prompt(word: Untrusted<Str>, x: Untrusted<Str>) -> Untrusted<Str> {\n  "Say \\"{word}\\" {x}\\n`$\\{`"\n}')
  assert.equal(withBlock('no markers', 'x'), null)
})
