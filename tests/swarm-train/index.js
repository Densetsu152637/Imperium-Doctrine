// Entry point so `node --test tests/swarm-train` works.
import '../sandbox-home.mjs'; // first: no test writes into the real home
import('./markers.test.mjs');
import('./ancestry.test.mjs');
import('./named-tests.test.mjs');
import('./undo.test.mjs');
import('./launch.test.mjs');
