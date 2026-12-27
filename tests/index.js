// Entry point so `node --test tests` runs the suites that CI runs per directory (.github/workflows/docs.yml). Each
// directory entry loads its own tests, which register with node:test. tests/pursue has its own replay runner (CI runs
// `node tests/pursue/index.js`), so it is not loaded here.
import('./check-docs/index.js');
import('./orchestrations/index.js');
import('./hooks/index.js');
import('./xhost/index.js');
import('./tools-pin/index.js');
import('./local-proof/index.js');
import('./swarm-train/index.js');
import('./push-watch/index.js');
