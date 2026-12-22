// Where `view` may write. The page holds the whole plan, so it must not land where Git would pick it up.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { attempt, err, ok } from '../result.mjs';

/** Run git in a folder, ignoring any repository that the caller's environment points at. Returns the exit code or null. */
function git(cwd, args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k)));
  return spawnSync('git', args, { cwd, env, stdio: 'ignore', windowsHide: true, timeout: 10000 }).status;
}

const parents = (dir) => (path.dirname(dir) === dir ? [dir] : [dir, ...parents(path.dirname(dir))]);

/**
 * The real path the page will be written to, or an error. Inside a Git work tree the file must be ignored and untracked,
 * unless force is set. When Git cannot answer, the answer is no.
 */
export function checkTarget(file, { force = false } = {}) {
  if (!/\.html?$/i.test(file)) return err(`--out must name an .html file (got ${path.basename(file)})`);
  const existing = parents(path.dirname(file)).find((d) => fs.existsSync(d));
  if (!existing) return err(`no such folder: ${path.dirname(file)}`);
  const real = attempt(() => fs.realpathSync(existing));
  if (!real.ok) return real;
  const target = path.join(real.value, path.relative(existing, file));
  if (force || !parents(real.value).some((d) => fs.existsSync(path.join(d, '.git')))) return ok(target);
  const tracked = git(real.value, ['ls-files', '--error-unmatch', '--', target]) === 0;
  if (!tracked && git(real.value, ['check-ignore', '-q', '--', target]) === 0) return ok(target);
  return err(`${target} is inside a Git repository and ${tracked ? 'tracked' : 'not ignored'}; the page contains the plan's whole text. Write it elsewhere, ignore it, or pass --force`);
}
