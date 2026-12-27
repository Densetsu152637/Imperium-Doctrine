// Warnings about a shell command before it runs; they never block. A write to a fixed name directly in /tmp (other
// sessions share it), and a `git commit` of files holding conflict markers. git is started only for a commit.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { str } from './hook-io.mjs';
import { parseScript, parseShell } from './shell-parse.mjs';

const OUTPUT_TOOLS = new Set(['curl', 'sort', 'gcc', 'g++', 'clang', 'rustc', 'ffmpeg']);

/** The files one command writes through its own arguments: tee, cp and mv targets, and `-o` of a few tools. */
function argumentTargets([program, ...args]) {
  const name = program.split(/[\\/]/).at(-1);
  const plain = args.filter((arg) => !arg.startsWith('-'));
  if (name === 'tee') return plain;
  if (name === 'cp' || name === 'mv') return plain.length > 1 ? [plain.at(-1)] : [];
  if (!OUTPUT_TOOLS.has(name) && !(name === 'go' && args[0] === 'build')) return [];
  return args.flatMap((arg, i) => {
    if (arg === '-o' || arg === '--output') return args[i + 1] ? [args[i + 1]] : [];
    return arg.startsWith('--output=') ? [arg.slice('--output='.length)] : [];
  });
}

/** The first fixed file directly in /tmp that the command writes, or ''. */
export function fixedTmpWrite(command, shell = 'bash') {
  const { cmds, writes } = parseScript(command, { shell });
  return [...writes, ...cmds.flatMap(({ words }) => argumentTargets(words))]
    .find((file) => /^\/tmp\/[^/$`*?{}\x00-\x1f]+$/.test(file) && !file.includes('XXX')) ?? '';
}

const winPath = (dir) => (process.platform === 'win32' ? dir.replace(/^\/([a-z])(\/|$)/i, '$1:/') : dir);

const VALUE_OPTIONS = /^(?:-[a-zA-Z]*[mFCct]|--(?:message|file|reuse-message|reedit-message|author|date|template|trailer))$/;

/** `{ all, only }` of `git commit` arguments: whether tracked changes are taken too, and any paths it names. */
function commitArgs(args) {
  let all = false;
  const only = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--') return { all, only: [...only, ...args.slice(i + 1)] };
    if (args[i] === '--all' || /^-[b-ln-suv-z]*a/.test(args[i])) all = true;
    if (VALUE_OPTIONS.test(args[i])) i += 1;
    else if (!args[i].startsWith('-')) only.push(args[i]);
  }
  return { all, only };
}

/** Add what one `git add` names to `target`; a dry run or an interactive add names nothing certain. */
function addArgs(args, dir, target) {
  if (args.some((a) => /^(?:-[a-zA-Z]*[npie]|--(?:dry-run|patch|interactive|edit))$/.test(a))) return;
  if (args.some((a) => a === '-u' || a === '--update')) target.all = true;
  if (args.some((a) => a === '-A' || a === '--all')) target.added.push(':/');
  target.added.push(...args.filter((a) => !a.startsWith('-')).map((a) => path.resolve(dir, winPath(a))));
}

/** What the first `git commit` in the command takes, as `{ dir, all, added, only }`, or null. */
function commitTarget(command, cwd, shell) {
  let dir = cwd;
  const target = { all: false, added: [] };
  for (const words of parseShell(command, { shell })) {
    if (/^(?:cd|pushd|Set-Location)$/i.test(words[0]) && words[1]) dir = path.resolve(dir, winPath(words.at(-1)));
    if (!/(?:^|[\\/])git(?:\.exe)?$/i.test(words[0])) continue;
    let at = 1;
    let here = dir;
    for (; words[at]?.startsWith('-'); at += 1) {
      if (words[at] === '-C') here = path.resolve(here, winPath(words[at + 1] ?? '.'));
      if (words[at] === '-C' || words[at] === '-c') at += 1;
    }
    if (words[at] === 'add') addArgs(words.slice(at + 1), here, target);
    if (words[at] !== 'commit') continue;
    const { all, only } = commitArgs(words.slice(at + 1));
    return { dir: here, all: all || target.all, added: target.added, only: only.map((a) => path.resolve(here, winPath(a))) };
  }
  return null;
}

const MARKS = [/^<{7}(?: |\r?$)/, /^={7}\r?$/, /^>{7}(?: |\r?$)/];
const DOCUMENT = /\.(?:md|mdx|markdown|rst|adoc|txt)$/i;

/** True when the added lines hold all three kinds of conflict marker; in a document, outside fenced code blocks. */
export function conflicted(lines, document) {
  const kinds = new Set();
  let fence = '';
  for (const { text, added } of lines) {
    const mark = document && /^ {0,3}(`{3,}|~{3,})/.exec(text)?.[1];
    if (mark && !fence) fence = mark;
    else if (mark && mark.startsWith(fence)) fence = '';
    const kind = added && !fence ? MARKS.findIndex((m) => m.test(text)) : -1;
    if (kind >= 0) kinds.add(kind);
  }
  return kinds.size === MARKS.length;
}

/** The new side of each file in a diff, as `Map<file, { text, added }[]>`. */
function newSides(diff) {
  const files = new Map();
  let lines = null;
  let header = true;
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) header = true;
    else if (header && line.startsWith('+++ ')) files.set(line.slice(6).trim(), lines = []);
    else if (line.startsWith('@@')) header = false;
    else if (!header && (line[0] === '+' || line[0] === ' ')) lines.push({ text: line.slice(1), added: line[0] === '+' });
  }
  return files;
}

const git = (cwd, args) => execFileSync('git', ['-c', 'core.quotePath=false', ...args],
  { cwd, encoding: 'utf8', timeout: 3000, maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });

const DIFF = ['--no-color', '--no-ext-diff', '--no-textconv', '--src-prefix=a/', '--dst-prefix=b/'];

/** Files this diff would commit with conflict markers; a document is read again whole, to see its code blocks. */
function markedInDiff(dir, range, paths, skip = new Set()) {
  const sides = newSides(git(dir, ['diff', ...range, '-U0', ...DIFF, '--', ...paths]));
  const marked = [...sides].filter(([file, lines]) => !skip.has(file) && conflicted(lines, false)).map(([file]) => file);
  return marked.filter((file) => !DOCUMENT.test(file)
    || conflicted(newSides(git(dir, ['diff', ...range, '-U1000000', ...DIFF, '--', `:(top,literal)${file}`])).get(file) ?? [], true));
}

/** The files the commit really takes that hold conflict markers: staged ones and those its `git add` names. */
export function markedFiles({ dir, all, added, only }) {
  if (only.length) return markedInDiff(dir, ['HEAD'], only);
  if (all) return markedInDiff(dir, ['HEAD'], []);
  if (!added.length) return markedInDiff(dir, ['--cached'], []);
  // A re-added file is committed as it is now, not as it was staged before.
  const readded = new Set(git(dir, ['diff', 'HEAD', '--name-only', '--', ...added]).split('\n').filter(Boolean));
  const untracked = git(dir, ['ls-files', '-z', '--others', '--exclude-standard', '--', ...added]).split('\0').filter(Boolean)
    .filter((file) => conflicted(fs.readFileSync(path.resolve(dir, file), 'utf8').split('\n').map((text) => ({ text, added: true })), DOCUMENT.test(file)));
  return [...markedInDiff(dir, ['--cached'], [], readded), ...markedInDiff(dir, ['HEAD'], added), ...untracked];
}

function conflictWarning(command, cwd, shell) {
  if (!/\bcommit\b/.test(command)) return '';
  const target = commitTarget(command, cwd, shell);
  if (!target) return '';
  const files = markedFiles(target);
  return files.length ? `Conflict markers in files about to be committed: ${files.slice(0, 5).join(', ')}. Resolve them before the commit. The call is unchanged.` : '';
}

/** The warnings for a PreToolUse shell call; [] in the ordinary case and on any failure. */
export function commandWarnings(input) {
  const command = str(input.tool_input?.command);
  const warnings = [];
  if (!command) return warnings;
  const shell = input.tool_name === 'PowerShell' ? 'powershell' : 'bash';
  try {
    const file = fixedTmpWrite(command, shell);
    if (file) warnings.push(`This command writes ${file}, a fixed name in the shared /tmp that another session can overwrite. Use your session's own scratch folder, or mktemp. The call is unchanged.`);
  } catch { /* advisory only */ }
  try {
    const marked = conflictWarning(command, str(input.cwd) || process.cwd(), shell);
    if (marked) warnings.push(marked);
  } catch { /* not a repository, or git is missing */ }
  return warnings;
}
