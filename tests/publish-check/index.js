// Entry point for `node --test tests/publish-check`. Node 22+ treats a directory argument as a module path, so this
// file loads every *.test.mjs in this directory (the tests register themselves with node:test).
require('../sandbox-home.mjs'); // first: no test writes into the real home
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

(async () => {
  const files = fs.readdirSync(__dirname).filter((f) => f.endsWith('.test.mjs')).sort();
  for (const f of files) await import(pathToFileURL(path.join(__dirname, f)).href);
})();
