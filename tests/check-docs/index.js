// Entry point so `node --test tests/check-docs` works: Node resolves the directory to this file.
require('../sandbox-home.mjs'); // first: no test writes into the real home
const { lstatSync, readdirSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { pathToFileURL } = require('node:url');

import('./cases.mjs');
import('./guards.mjs');
import('./routes.mjs');
import('./lanes.mjs');
import('./eval-cases.mjs');
import('./workflow-scripts.mjs');
import('./capture-rule.mjs');
import('./pr-backlog-sweep.mjs');
import('./land-chain.mjs');
import('./ledger-contract.mjs');
import('./request-queue.mjs');
import('./threat-model-gate.mjs');
import('./critic-class.mjs');
import('./agent-models.mjs');
import('./ci-scope.mjs');
import('./pr-text.mjs');
import('./iwc-manifest.mjs');
import('./procedure-collection.mjs');
import('./aedile.mjs');

function reportCollectionFailure(name, error) {
  test(name, async () => {
    throw error;
  });
}

async function collectProcedures() {
  const directory = join(__dirname, 'procedures');
  if (!lstatSync(directory, { throwIfNoEntry: false })?.isDirectory()) return;

  const procedures = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.mjs'))
    .map((entry) => entry.name)
    .toSorted();
  for (const name of procedures) {
    try {
      await import(pathToFileURL(join(directory, name)));
    } catch (error) {
      reportCollectionFailure(`import procedure ${name}`, error);
    }
  }
}

collectProcedures().catch((error) => {
  reportCollectionFailure('discover documentation procedure tests', error);
});
