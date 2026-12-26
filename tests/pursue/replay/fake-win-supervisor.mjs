import fs from 'node:fs';
import path from 'node:path';

const [directory, mode] = process.argv.slice(2);
const watchdog = setTimeout(() => process.exit(1), 4500);
const result = (text, code) => {
  clearTimeout(watchdog);
  fs.writeFileSync(path.join(directory, 'result'), text);
  process.exit(code);
};

if (mode === 'denied') result('error create job (Windows error 5)', 1);
if (mode !== 'slow-setup') {
  fs.writeFileSync(path.join(directory, 'ready'), 'ready');
  process.stdin.setEncoding('ascii');
  let input = '';
  process.stdin.on('data', (chunk) => {
    input += chunk;
    if (!input.endsWith('stop\n')) return;
    if (mode === 'late-zero') result('exit 0', 0);
    if (mode === 'kill-failure') result('unknown termination denied', 1);
    if (mode === 'missing-proof') process.exit(0);
  });
}
