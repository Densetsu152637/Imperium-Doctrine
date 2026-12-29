// Entry point so `node --test tests/tools-pin` works.
import '../sandbox-home.mjs'; // first: no test writes into the real home
import('./pin.test.mjs');
import('./dependency-updates.test.mjs');
import('./commands.test.mjs');
import('./quiet-git.test.mjs');
