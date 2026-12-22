// Temporary guard while these tools move to Imperium-Tools: each path in tools-freeze.json must keep, at the checked-out
// commit, the Git object ID it had at the import commit. Object IDs need no history and no network. Delete this script,
// the list, the `freeze` job and their test when Doctrine takes the tools back as pinned copies.
//   node .github/tools-freeze.mjs [repository root]
// Exit 0: unchanged; 1: a path differs, is missing, or cannot be checked.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ID = /^[0-9a-f]{40}$/;
export const LIST = '.github/tools-freeze.json';

/** The frozen list, as `{ ok: true, value } | { ok: false, error }`. An empty or malformed list is an error. */
export const readList = (root) => {
  try {
    const list = JSON.parse(readFileSync(join(root, LIST), 'utf8'));
    const entries = Object.entries(list?.paths ?? {});
    const valid = ID.test(list?.commit) && entries.length > 0 && entries.every(([path, id]) => path && ID.test(id));
    return valid ? { ok: true, value: list } : { ok: false, error: `${LIST}: needs a commit and at least one path, each with a 40-digit object ID` };
  } catch (error) {
    return { ok: false, error: `${LIST}: ${error.message}` };
  }
};

/** The object ID of `path` at HEAD, or null when HEAD has no such path or Git cannot say. */
const headId = (root, path) => {
  try {
    return execFileSync('git', ['-C', root, 'rev-parse', '--verify', '--quiet', `HEAD:${path}`], { encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
};

/** `{ ok: true, value: paths } | { ok: false, error: string[] }`. */
export const checkFreeze = (root) => {
  const list = readList(root);
  if (!list.ok) return { ok: false, error: [list.error] };
  const entries = Object.entries(list.value.paths);
  const problems = entries.flatMap(([path, expected]) => {
    const found = headId(root, path);
    return found === expected ? [] : [`${path}: ${found === null ? 'missing at HEAD' : `is ${found}`}, frozen as ${expected}`];
  });
  return problems.length ? { ok: false, error: problems } : { ok: true, value: entries.map(([path]) => path) };
};

const HELP = `These paths are moving to Imperium-Tools and are frozen. Make the change there. For an urgent fix, change the file
and its object ID in ${LIST} in one pull request, and link the matching Imperium-Tools pull request.`;

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = checkFreeze(resolve(process.argv[2] ?? fileURLToPath(new URL('..', import.meta.url))));
  process.stdout.write(result.ok ? `tools freeze: ${result.value.length} paths unchanged\n` : `${result.error.join('\n')}\n${HELP}\n`);
  process.exitCode = result.ok ? 0 : 1;
}
