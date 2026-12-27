// Scripted replays for pursued goals. `node tests/pursue/index.js` runs every case; `node tests/pursue/index.js
// <case> [<case>...]` runs only the named ones (the plan's Verify lines) and fails on an unknown name.
require('../sandbox-home.mjs'); // first: no test writes into the real home
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

(async () => {
  const files = fs.readdirSync(__dirname).filter((f) => f.endsWith('.test.mjs')).sort();
  const names = [];
  for (const f of files) {
    const mod = await import(pathToFileURL(path.join(__dirname, f)).href);
    names.push(...(mod.CASES ?? []));
  }
  const unknown = process.argv.slice(2).filter((n) => !names.includes(n));
  if (unknown.length) {
    process.stderr.write(`unknown replay case(s): ${unknown.join(', ')}; known: ${names.join(', ')}\n`);
    process.exitCode = 1;
  }
})();
