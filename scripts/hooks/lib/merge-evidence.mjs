import fs from 'node:fs';
import path from 'node:path';
import { readOwnerOverrides } from './owner-overrides.mjs';

// The `merge_evidence` setting (skill git-publication, Merge evidence): a project's line, else the user's plugin
// option, else the user's owner-override line, else the default. Unknown or unreadable counts as the stricter value.
export const VALUES = ['local-proof', 'hosted-ci'];
const STRICT = 'hosted-ci';
const PROJECT_FILES = ['AGENTS.md', 'CLAUDE.md'];

/** The values of the standalone `merge_evidence:` lines at the project root, fenced examples excluded. */
function projectValues(cwd) {
  let root = path.resolve(cwd);
  while (!fs.existsSync(path.join(root, '.git'))) {
    if (path.dirname(root) === root) { root = path.resolve(cwd); break; }
    root = path.dirname(root);
  }
  const found = [];
  for (const name of PROJECT_FILES) {
    let text;
    try {
      text = fs.readFileSync(path.join(root, name), 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    const lines = text.replace(/^\uFEFF/, '').replace(/^(```|~~~)[\s\S]*?^\1/gm, '').split(/\r?\n/);
    const values = lines.map((l) => /^merge_evidence:(.*)$/.exec(l)?.[1].trim()).filter((v) => v !== undefined);
    if (values.length) found.push(values.at(-1));
  }
  return found;
}

function resolved(values, source) {
  if (values.some((v) => !VALUES.includes(v))) return { value: STRICT, source, problem: 'unknown value' };
  return { value: values.includes(STRICT) ? STRICT : values[0], source };
}

export function mergeEvidence(env = process.env, cwd = '') {
  let source = 'project';
  try {
    if (cwd) {
      const project = projectValues(cwd);
      if (project.length) return resolved(project, source);
    }
    source = 'user';
    const option = String(env.CLAUDE_PLUGIN_OPTION_MERGE_EVIDENCE ?? '').trim();
    if (option) return resolved([option], source);
    const line = readOwnerOverrides(env).merge_evidence;
    if (line !== undefined) return resolved([line], source);
  } catch {
    return { value: STRICT, source, problem: 'unreadable' };
  }
  return { value: VALUES[0], source: 'default' };
}

export function mergeEvidenceLine(env, cwd) {
  const { value, source, problem } = mergeEvidence(env, cwd);
  if (source === 'default') return `merge_evidence: ${value}`;
  return `merge_evidence: ${value} (${source}${problem ? ` setting ${problem}, so the stricter value` : ''})`;
}
