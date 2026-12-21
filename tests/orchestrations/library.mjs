// Temporary copies of the library for the tests that check a changed or broken orchestration. The repository is never
// changed: a copy holds the scripts, the agent profiles, the workflows and the orchestrations, and a test edits only
// the copy. The caller removes it with `rmSync(dir, { recursive: true, force: true })`.
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** A temporary copy of the library, as a directory path. */
export function copyLibrary() {
  const dir = mkdtempSync(join(tmpdir(), 'orchestrations-'));
  for (const part of ['scripts', 'agents', 'workflows', 'orchestrations']) cpSync(join(root, part), join(dir, part), { recursive: true });
  return dir;
}

/** Replace `from` with `to` in a file of a copy, and return the new text. Throws when `from` is not in the file. */
export function editCopy(library, relativePath, from, to) {
  const path = join(library, relativePath);
  const text = readFileSync(path, 'utf8');
  if (!text.includes(from)) throw new Error(`${relativePath} does not contain ${JSON.stringify(from)}`);
  const changed = text.replace(from, to);
  writeFileSync(path, changed);
  return changed;
}
