// Entry point so `node --test tests/orchestrations` works: Node resolves the directory to this file.
import '../sandbox-home.mjs'; // first: no test writes into the real home
import('./schema.mjs');
import('./contracts.mjs');
import('./trace.mjs');
import('./owner-overrides.mjs');
import('./cli.mjs');
import('./ratio-static.test.mjs');
import('./migrate.test.mjs');
import('./swarm-tiers.test.mjs');
import('./swarm-train.test.mjs');
import('./quick-checks.test.mjs');
import('./implement-node.test.mjs');
import('./chains.test.mjs');
import('./ratio-packages.test.mjs');
import('./parity.mjs');
import './strict-replies.mjs';
