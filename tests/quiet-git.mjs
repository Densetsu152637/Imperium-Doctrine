// Git can start automatic maintenance after a commit. Its lock files can disappear while tests list or read a repository.
// Import this helper in tests that create Git repositories. A temporary config applies to Git processes that inherit the
// test environment, including clones and local pushes. The user's global config is included read-only.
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
