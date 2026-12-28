// Entry point so `node --test tests/push-watch` works.
import '../sandbox-home.mjs'; // first: no test writes into the real home
import('./rules.test.mjs');
import('./records.test.mjs');
import('./setup.test.mjs');
import('./push.test.mjs');
import('./failures.test.mjs');
import('./damage.test.mjs');
