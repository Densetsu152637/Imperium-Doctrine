// Entry point so `node --test tests/xhost` runs every cross-host suite (DCT-XHOST): Node resolves the directory to this file.
import '../sandbox-home.mjs'; // first: no test writes into the real home
import('./claude-surface/surface.test.mjs');
import('./registry/registry.test.mjs');
import('./neutralisation/neutralisation.test.mjs');
import('./pack/pack.test.mjs');
import('./release-inventory.test.mjs');
import('./install/install.test.mjs');
import('./codex/codex.test.mjs');
import('./antigravity/antigravity.test.mjs');
import('./workflows/index.js');
import('./workflow-tiers/index.js');
import('./hooks/index.js');
import('./codex/validator.test.mjs');
import('./codex/marketplace.test.mjs');
import('./antigravity/validator.test.mjs');
