// Git in test repositories does nothing in the background: after a commit it starts automatic maintenance, whose lock
// files appear and vanish under a test that lists or removes the repository. Import this in every test that creates one.
// It is a global config file, not `-c` or GIT_CONFIG_COUNT, so that it also reaches the Git calls of the code under
// test, of clones and of the receiving side of a local push. The machine's own global config stays included.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

const inherited = process.env.GIT_CONFIG_GLOBAL
  ? [process.env.GIT_CONFIG_GLOBAL]
  : [join(homedir(), '.config', 'git', 'config'), join(homedir(), '.gitconfig')];
const dir = mkdtempSync(join(tmpdir(), 'quiet-git-'));
const file = join(dir, 'gitconfig');
writeFileSync(file, [
  ...inherited.map((path) => `[include]\n\tpath = ${JSON.stringify(path.replace(/\\/g, '/'))}`),
  '[maintenance]\n\tauto = false',
  '[gc]\n\tauto = 0\n\tautoDetach = false',
  '[receive]\n\tautogc = false',
  '',
].join('\n'));
process.env.GIT_CONFIG_GLOBAL = file;
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
