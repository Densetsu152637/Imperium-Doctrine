import '../../sandbox-home.mjs';
// A release must carry the complete offline tool. Hosted Python must discover the suite.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../../../', import.meta.url);

test('the hardware trace entry point and standalone presentation ship inside the plugin', () => {
  const folder = new URL('plugins/imperium-tools/tools/hw_trace/', root);
  for (const file of ['__main__.py', 'README.md', 'report.css', 'report.py', 'capture.py']) {
    assert.ok(existsSync(new URL(file, folder)), file);
  }
});

test('the hosted Python job explicitly discovers the hardware trace suite', () => {
  const workflow = readFileSync(new URL('.github/workflows/ci.yml', root), 'utf8');
  assert.match(workflow, /working-directory: plugins\/imperium-tools\/tools/);
  assert.match(workflow, /os: \[ubuntu-latest, windows-latest\]/);
  assert.match(workflow, /uv run --no-project --python 3\.12 python -B -m unittest discover -s \.\.\/\.\.\/\.\.\/tests\/hw_trace\b/);
});
