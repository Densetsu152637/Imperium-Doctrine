// Entry point so `node --test tests` runs the suites that CI runs per directory (.github/workflows/docs.yml). Each
// directory entry loads its own tests, which register with node:test. tests/pursue has its own replay runner (CI runs
// `node tests/pursue/index.js`), and tests/merge-train is not run by CI, so neither is loaded here.
import('./check-docs/index.js');
import('./orchestrations/index.js');
import('./usage-report/index.js');
import('./hooks/index.js');
import('./xhost/index.js');
import('./retire/index.js');
import('./changelog/index.js');
import('./plan/index.js');
