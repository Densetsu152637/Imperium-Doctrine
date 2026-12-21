// Entry point so `node --test tests/xhost` runs every cross-host suite (DCT-XHOST): Node resolves the directory to this file.
import('./claude-surface/surface.test.mjs');
import('./registry/registry.test.mjs');
import('./neutralisation/neutralisation.test.mjs');
import('./pack/pack.test.mjs');
import('./install/install.test.mjs');
import('./codex/codex.test.mjs');
import('./antigravity/antigravity.test.mjs');
import('./workflows/index.js');
import('./workflow-tiers/index.js');
