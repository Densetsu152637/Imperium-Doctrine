// Warnings about a shell command before it runs; they never block. A write to a fixed name directly in /tmp (other
// sessions share it), and a `git commit` of files holding conflict markers. git is started only for a commit.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { str } from './hook-io.mjs';
import { parseShell } from './shell-parse.mjs';

const TARGET = String.raw`["']?(\/tmp\/[^\s"';|&<>()]+)`;
const WRITES = [
  String.raw`(?:^|[^<>=-])(?:\d|&)?>{1,2}\|?[ \t]*${TARGET}`,
  String.raw`\btee\s+(?:-\S+\s+)*${TARGET}`,
  String.raw`\b(?:curl|sort|gcc|g\+\+|clang|rustc|ffmpeg|go build)\b[^|;&\n]*\s(?:-o|--output)[ =]*${TARGET}`,
  String.raw`(?:^|[;&|])[ \t]*(?:cp|mv)[ \t]+[^;&|<>\n]*[ \t]${TARGET}["']?[ \t]*(?=$|[;&|]|\d?>)`,
];

/** The command without heredoc bodies, quoted text holding blanks, and comments, so that only real targets remain. */
function code(command) {
  return command
    .replace(/(<<-?[ \t]*(["']?)([A-Za-z_]\w*)\2[^\n]*)\n[\s\S]*?\n[ \t]*\3(?=\r?\n|$)/g, '$1')
    .replace(/"[^"]*\s[^"]*"|'[^']*\s[^']*'/g, 'text')
    .replace(/(^|\s)#[^\n]*/g, '$1');
}

/** The first fixed file directly in /tmp that the command writes, or ''. */
export function fixedTmpWrite(command) {
  const text = code(command);
  for (const source of WRITES) {
    for (const match of text.matchAll(new RegExp(source, 'gm'))) {
      if (!/^\/tmp\/[^/$`*?{}]+$/.test(match[1]) || /XXX/.test(match[1])) continue;
      return match[1];
    }
  }
  return '';
}

const winPath = (dir) => (process.platform === 'win32' ? dir.replace(/^\/([a-z])(\/|$)/i, '$1:/') : dir);

/** `{ dir, all }` of the first `git commit` in the command, or null. `all`: unstaged changes are committed too. */
function commitTarget(command, cwd, shell) {
  let dir = cwd;
  let adds = false;
  for (const words of parseShell(command, { shell })) {
    if (/^(?:cd|pushd|Set-Location)$/i.test(words[0]) && words[1]) dir = path.resolve(dir, winPath(words.at(-1)));
    if (!/(?:^|[\\/])git(?:\.exe)?$/i.test(words[0])) continue;
    let at = 1;
    let here = dir;
    for (; words[at]?.startsWith('-'); at += 1) {
      if (words[at] === '-C') here = path.resolve(here, winPath(words[at + 1] ?? '.'));
      if (words[at] === '-C' || words[at] === '-c') at += 1;
    }
    if (words[at] === 'add') adds = true;
    if (words[at] === 'commit') return { dir: here, all: adds || words.slice(at + 1).some((w) => w === '--all' || /^-[a-z]*a/.test(w)) };
  }
  return null;
}

const MARKS = [/^\+<{7}(?: |\r?$)/, /^\+={7}\r?$/, /^\+>{7}(?: |\r?$)/];

/** Files whose added lines in a `-U0` diff hold all three kinds of conflict marker. */
export function markedFiles(diff) {
  const found = new Map();
  let file = '';
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) file = line.slice(6).trim();
    const kind = MARKS.findIndex((mark) => mark.test(line));
    if (kind >= 0) found.set(file, (found.get(file) ?? new Set()).add(kind));
  }
  return [...found].filter(([, kinds]) => kinds.size === MARKS.length).map(([name]) => name);
}

function conflictWarning(command, cwd, shell) {
  if (!/\bcommit\b/.test(command)) return '';
  const target = commitTarget(command, cwd, shell);
  if (!target) return '';
  const diff = execFileSync('git', ['diff', target.all ? 'HEAD' : '--cached', '-U0', '--no-color', '--no-ext-diff', '--no-textconv', '--src-prefix=a/', '--dst-prefix=b/'],
    { cwd: target.dir, encoding: 'utf8', timeout: 3000, maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  const files = markedFiles(diff);
  return files.length ? `Conflict markers in files about to be committed: ${files.slice(0, 5).join(', ')}. Resolve them before the commit. The call is unchanged.` : '';
}

/** The warnings for a PreToolUse shell call; [] in the ordinary case and on any failure. */
export function commandWarnings(input) {
  const command = str(input.tool_input?.command);
  const warnings = [];
  if (!command) return warnings;
  try {
    const file = fixedTmpWrite(command);
    if (file) warnings.push(`This command writes ${file}, a fixed name in the shared /tmp that another session can overwrite. Use your session's own scratch folder, or mktemp. The call is unchanged.`);
  } catch { /* advisory only */ }
  try {
    const shell = input.tool_name === 'PowerShell' ? 'powershell' : 'bash';
    const marked = conflictWarning(command, str(input.cwd) || process.cwd(), shell);
    if (marked) warnings.push(marked);
  } catch { /* not a repository, or git is missing */ }
  return warnings;
}
