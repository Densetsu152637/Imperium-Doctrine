import fs from 'node:fs';
import path from 'node:path';

const directory = process.argv[2];
// Every process the replay launches has an independent short watchdog.
const shell = process.argv[3] === 'posix-background' ? Number(process.argv[4]) : process.ppid;
const watchdog = setTimeout(() => {
  fs.writeFileSync(path.join(directory, 'watchdog-fired'), '');
}, 4000);

fs.writeFileSync(path.join(directory, 'tree-ready.json'), JSON.stringify({
  shell,
  descendant: process.pid,
  started: Date.now(),
}));
if (process.argv[3] === 'watch-parent') {
  const checkParent = setInterval(() => {
    try {
      process.kill(shell, 0);
    } catch (error) {
      if (error.code !== 'ESRCH') return;
      clearInterval(checkParent);
      fs.writeFileSync(path.join(directory, 'parent-exited'), '');
    }
  }, 20);
  checkParent.unref();
}
process.on('exit', () => clearTimeout(watchdog));
