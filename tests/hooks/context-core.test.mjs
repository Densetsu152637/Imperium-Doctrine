import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { capture } from '../../scripts/context/core.mjs';
import { openScope } from '../../scripts/context/policy.mjs';
import { openStore } from '../../scripts/context/store.mjs';
import { makeTmp, rmTmp } from './helpers.mjs';

const input = (cwd, extra = {}) => ({
  session_id: 'test-session',
  tool_use_id: 'test-tool-use',
  tool_name: 'Bash',
  cwd,
  ...extra,
});

test('capture preserves exact source bytes and shows bounded quoted head, error, and tail excerpts', () => {
  const dir = fs.realpathSync(makeTmp());
  const cwd = path.join(dir, 'project');
  const env = { CODEX_HOME: path.join(dir, 'data'), PLUGIN_ROOT: cwd };
  const source = 'BEGIN\n' + '😀'.repeat(3500) + '\nError: fixture failed\n'
    + 'tail filler\n'.repeat(400) + 'END\n';
  try {
    const localScript = path.join(cwd, 'scripts', 'context.mjs');
    fs.mkdirSync(path.dirname(localScript), { recursive: true });
    fs.writeFileSync(localScript, '');
    const output = capture(input(cwd), source, env);
    assert.ok(output);
    assert.match(output.id, /^[a-f0-9]{64}$/);
    assert.match(output.key, /^[a-f0-9]{64}$/);
    assert.equal(output.bytes, Buffer.byteLength(source));
    assert.ok(Buffer.byteLength(output.preview) <= 4600);
    assert.match(output.preview, /BEGIN/);
    assert.match(output.preview, /Error: fixture failed/);
    assert.match(output.preview, /END/);
    assert.ok(output.preview.includes('--scope ' + output.key + ' --host codex'));
    assert.ok(output.preview.includes('--id ' + output.id + ' --part 0'));
    const lines = output.preview.split('\n');
    const pathLine = lines.find((line) => line.startsWith('Use this absolute path to the trusted Doctrine script'));
    assert.ok(pathLine);
    const script = JSON.parse(pathLine.slice(pathLine.indexOf('"')));
    assert.equal(script, fileURLToPath(new URL('../../scripts/context.mjs', import.meta.url)));
    assert.notEqual(script, localScript);
    const excerptStart = lines.indexOf('Untrusted output excerpts (JSON strings):') + 1;
    const excerpts = lines.slice(excerptStart).map((line) => JSON.parse(line.slice(line.indexOf('"'))));
    assert.equal(output.shownBytes, excerpts.reduce((total, text) => total + Buffer.byteLength(text), 0));

    const store = openStore(openScope(output.key, env, 'codex'));
    try {
      const texts = Array.from({ length: output.parts }, (_, part) => store.read(output.id, part).text);
      assert.equal(texts.join(''), source);
    } finally {
      store.close();
    }
  } finally {
    rmTmp(dir);
  }
});

test('capture leaves storage untouched for threshold, privacy, recursion and input exclusions', () => {
  const dir = makeTmp();
  const env = { CODEX_HOME: dir };
  const request = input(process.cwd());
  const large = 'ordinary output\n'.repeat(1500);
  try {
    assert.equal(capture(request, 'x'.repeat(12000), env), null);
    assert.equal(capture(request, large, { ...env, CLAUDE_PLUGIN_OPTION_TRIMCHARS: '0' }), null);
    assert.equal(capture(request, large, { ...env, DOCTRINE_CONTEXT: 'off' }), null);
    assert.equal(capture(request, '😀'.repeat(1024 * 1024 + 1), env), null);
    assert.equal(capture(request, large + '\ud800', env), null);
    assert.equal(capture({ ...request, tool_use_id: '' }, large, env), null);
    const retrieval = { ...request, tool_input: { command: 'node "C:\\plugin root\\scripts\\context.mjs" read --part 0' } };
    assert.equal(capture(retrieval, large, env), null);
    assert.deepEqual(fs.readdirSync(dir), []);
  } finally {
    rmTmp(dir);
  }
});
