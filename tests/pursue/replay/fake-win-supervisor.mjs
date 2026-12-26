import fs from 'node:fs';

const mode = process.argv[2];
const watchdog = setTimeout(() => process.exit(1), mode === 'slow-setup' ? 18000 : 4500);
const status = (text) => fs.writeSync(3, text + '\n');
const result = (text, code) => {
  clearTimeout(watchdog);
  status(text);
  process.exit(code);
};

if (mode === 'denied') result('error create job (Windows error 5)', 1);
if (mode === 'silent-denial') process.exit(1);
if (mode === 'invalid-setup') result('unexpected', 1);
if (mode !== 'slow-setup') {
  status('ready');
  process.stdin.setEncoding('ascii');
  let input = '';
  let started = false;
  process.stdin.on('data', (chunk) => {
    input += chunk;
    const fields = input.split('\n');
    if (fields.length >= 3 && !started) {
      started = true;
      if (mode === 'oversized') status('x'.repeat(256));
      if (mode === 'invalid-result') status('exit NaN');
      if (mode === 'torn-frame') {
        fs.writeSync(3, 'exit 0');
        process.exit(0);
      }
      if (mode === 'spoofed-stdout') process.stdout.write('exit 0\n');
      if (mode === 'retired-hung') status('exit 0');
    }
    if (!input.endsWith('stop\n')) return;
    if (mode === 'late-zero') result('exit 0', 0);
    if (mode === 'kill-failure') result('unknown termination denied', 1);
    if (mode === 'stopped-hung') status('stopped');
    if (mode === 'missing-proof' || mode === 'spoofed-stdout') process.exit(0);
  });
}
