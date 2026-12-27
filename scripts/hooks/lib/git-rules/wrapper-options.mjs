// Value-taking options of the command wrappers the git guard looks through. Each wrapper has its own table, because
// the same letter means different things (`wsl -e` starts the command, `xargs -E` takes a value, `nice -n` takes a
// number). Matching is exact: `-E` and `-e` are different options. A wrong table makes the guard read an option's
// value as the command, or the command as an option's value, so the wrapped command goes unanalysed.

/** Options that take the next word as their value, per wrapper (long options also accept `--name=value`). */
export const VALUE_OPTIONS = {
  none: new Set(),
  nice: new Set(['-n', '--adjustment']),
  ionice: new Set(['-c', '-n', '-p', '-P', '-u', '--class', '--classdata', '--pid', '--pgid', '--uid']),
  // GNU xargs: -e, -i and -l (and --eof, --max-lines, --replace) take their value only attached (`-eEOF`, `--eof=x`),
  // so they are not listed; listing them would swallow the command.
  xargs: new Set(['-a', '-d', '-E', '-I', '-L', '-n', '-P', '-s', '--arg-file', '--delimiter', '--max-args', '--max-procs', '--max-chars', '--process-slot-var']),
  timeout: new Set(['-k', '-s', '--kill-after', '--signal']),
  stdbuf: new Set(['-i', '-o', '-e', '--input', '--output', '--error']),
  // sudo and doas share one table; the short letters are a superset of both (doas -u and -C are in it).
  sudo: new Set(['-a', '-C', '-D', '-g', '-h', '-p', '-R', '-r', '-T', '-t', '-U', '-u', '-c', '-d', '--close-from', '--chdir', '--group', '--host', '--prompt', '--chroot', '--role', '--command-timeout', '--type', '--other-user', '--user']),
  time: new Set(['-f', '-o', '--format', '--output']),
  exec: new Set(['-a']),
  env: new Set(['-u', '-c', '-s', '-C', '-a', '--unset', '--chdir', '--argv0']),
  // wsl -e, --exec and -- start the Linux command and take no value, so they are not listed. wsl options are matched
  // case-insensitively (see CASE_FOLDED), so the names here are lower-case.
  wsl: new Set(['-d', '-u', '--distribution', '--user', '--cd', '--shell-type']),
};

/** Wrappers whose option names are matched case-insensitively (Windows programs); the rest match exactly. */
export const CASE_FOLDED = new Set(['wsl']);

/** Options that take a command line as their value, per wrapper: short letters (also clustered) and long names. */
export const COMMAND_OPTIONS = {
  su: { shorts: 'cC', longs: ['--command', '--session-command'] },
  script: { shorts: 'c', longs: ['--command'] },
};

/** Value options of wrappers that run a program after their own arguments. */
export const PROGRAM_OPTIONS = {
  flock: new Set(['-w', '-E', '--timeout', '--wait', '--conflict-exit-code']),
  chroot: new Set(['--userspec', '--groups']),
  watch: new Set(['-n', '--interval']),
};

/** Shell options that take a value (`bash -o pipefail -c '...'`). */
export const SHELL_VALUE_OPTIONS = new Set(['-o', '-O', '+o', '+O', '--rcfile', '--init-file']);

/** find primaries that run a command, ended by a `;` or `+` word. */
export const FIND_EXEC = new Set(['-exec', '-execdir', '-ok', '-okdir']);

/** PowerShell options (lower-case, without the dash) that take a value; any unambiguous prefix works in PowerShell. */
export const PS_VALUE_OPTIONS = ['executionpolicy', 'ep', 'windowstyle', 'w', 'inputformat', 'outputformat', 'workingdirectory', 'wd', 'configurationname', 'config', 'version', 'psconsolefile', 'custompipename', 'settingsfile'];

/**
 * Index of the first word of `w` from `from` that is not an option; options in `values` also consume the next word.
 * @param {string[]} w words
 * @param {number} from first index to look at
 * @param {Set<string>} values value-taking options of the wrapper
 * @param {boolean} [fold] match option names case-insensitively (the table is then lower-case)
 */
export function skipOptions(w, from, values, fold = false) {
  let i = from;
  while (i < w.length && w[i].startsWith('-')) i += values.has(fold ? w[i].toLowerCase() : w[i]) ? 2 : 1;
  return i;
}

// Namerefs. In Bash `declare -n r='a[@]'` makes even a quoted "$r" expand to one argument per array element, so a
// quoted path before a git subcommand is one argument only in a script that cannot create a nameref.

/** Builtins that set variable attributes. In Bash only the first three take -n; other shells give it to more of them. */
const DECLARING = new Set(['declare', 'typeset', 'local', 'readonly', 'export', 'private', 'integer', 'float']);
/** Option words of those builtins that create no nameref; any other option word may. */
const PLAIN_ATTRIBUTES = /^(?:--|[-+][aAfFgilrtuxp]+)$/;
/** Commands that run text or a file the guard does not follow in the current shell, or that rename or load commands. */
const RUNS_TEXT = new Set(['eval', 'source', '.', 'trap', 'alias', 'enable', 'mapfile', 'readarray', 'emulate', 'autoload', 'zmodload', 'nameref', 'fc', 'coproc']);
/** Words that may stand before the command the current shell runs. */
const BEFORE_COMMAND = new Set(['{', '}', '!', '-', 'if', 'then', 'else', 'elif', 'while', 'until', 'do', 'always', 'time', 'command', 'builtin', 'noglob', 'nocorrect']);
const TAKES_OPTIONS = new Set(['time', 'command', 'builtin']);
const ASSIGNMENT = /^[A-Za-z_]\w*(?:\[.*\])?\+?=/s;
/**
 * Whether a parenthesis touches an extended glob operator at the end of the command (`+(git)`, `gi@(t)`, `!(x)`). With
 * extglob off `!(cmd)` is a negated subshell, but the option may be set where the guard cannot see it (`bash -O`,
 * `shopt -s $E`, BASHOPTS), so only `! (cmd)` counts as the negation.
 */
export const endsInExtglob = (words, glued) => !!glued && /[+@!]$/.test(words.at(-1) ?? '');
/** An expansion (the parser leaves `$` for each substitution), a glob or a brace list: the word is known at run time only. */
const isDynamic = (word) => word === '' || (!/^\[\[?$/.test(word) && (/[$`*?[]/.test(word) || (word.includes('{') && /,|\.\./.test(word))));
/** A double-quoted word with a literal slash (`"$ROOT/tool"`): one word, and a path, so it names no builtin. */
const isQuotedPath = (raw) => raw.length < 4096 && /^"[^"\\`]*"$/.test(raw) && /\//.test(raw.replace(/\$\{[^}]*\}|\$\([^)]*\)/g, ''));

/**
 * Index of the first body word of a `for` or `select` at `at` whose body stands in the same list of words
 * (`for x do cmd`, `for ((;;)) { cmd`), or -1. After `in` the words are values (`for x in do; do`).
 */
export function loopBody(words, at) {
  for (let i = at + 1; i < words.length; i++) {
    if (words[i] === 'do' || words[i] === '{') return i + 1;
    if (words[i] === 'in' && i > at + 1) return -1;
  }
  return -1;
}

/** Position of the word that names the command, past assignments, keywords and prefixes that keep the current shell. */
function commandPosition(words) {
  let i = 0;
  for (;;) {
    const word = words[i];
    if (word === undefined) return i;
    if (word === 'function' || word === 'repeat') i += 2;
    else if (word === 'for' || word === 'select' || word === '[[') {
      // `for x do cmd` and zsh's `if [[ test ]] cmd` keep the command in the same list of words.
      const next = word === '[[' ? words.indexOf(']]', i) + 1 : loopBody(words, i);
      if (next <= 0) return i;
      i = next;
    } else if (BEFORE_COMMAND.has(word)) {
      i++;
      if (TAKES_OPTIONS.has(word)) while (words[i]?.startsWith('-')) i++;
    } else if (ASSIGNMENT.test(word) || /^\{\w+\}$/.test(word)) i++;
    else return i;
  }
}

/** Whether a declaring builtin at `at` may get -n: an option outside the plain ones, or one built at run time. */
function mayDeclareNameref(words, at) {
  for (let i = at + 1; i < words.length; i++) {
    const word = words[i];
    if (/^[-+]/.test(word)) {
      if (!PLAIN_ATTRIBUTES.test(word)) return true;
    } else return !ASSIGNMENT.test(word) && isDynamic(word);
  }
  return false;
}

/**
 * Whether a command changes what a later command name means, or runs its arguments in this shell: `jobs -x`, `shopt`
 * with extended globs, aliases or an unknown option, and a write to BASH_ALIASES or to a variable named at run time.
 */
function changesNames(plain, raw, at) {
  if (raw.some((x) => x.includes('BASH_ALIASES') || /\$\{![^}]*=/.test(x))) return true;
  const args = plain.slice(at + 1);
  switch (plain[at]) {
    case 'jobs': return args.some((a) => /^-\w*x/.test(a) || isDynamic(a));
    case 'shopt': return args.some((a) => a === 'extglob' || a === 'expand_aliases' || isDynamic(a));
    case 'printf': return args[0]?.startsWith('-v') && isDynamic(args[0] === '-v' ? args[1] ?? '' : args[0]);
    case 'read': case 'getopts': return args.some(isDynamic);
    default: return false;
  }
}

/**
 * Whether the script may create a nameref in the shell that runs it. Unsure counts as yes: a declaring builtin with an
 * option that is not plain (in any position, as `f declare -n r` may reach it through "$@"), a command name built at
 * run time, a command that runs text or arguments the guard does not follow (`coproc` in any position), or one
 * that changes what a later name means.
 * @param {{ words: string[], raw: string[], glued?: boolean, pattern?: boolean }[]} cmds the parsed commands of the script, function bodies included
 */
export function mayCreateNameref(cmds) {
  return cmds.some(({ words, raw, glued, pattern }) => {
    const plain = words.map((w) => w.replace(/\\/g, ''));
    if (plain.some((w, i) => w === 'nameref' || w === 'coproc' || (DECLARING.has(w) && mayDeclareNameref(plain, i)))) return true;
    const at = commandPosition(plain);
    if (changesNames(plain, raw, at)) return true;
    if (pattern) return false;
    if (endsInExtglob(plain, glued) && !plain.includes('[[')) return true;
    if (at >= plain.length) return false;
    return RUNS_TEXT.has(plain[at]) || (isDynamic(plain[at]) && !isQuotedPath(raw[at] ?? ''));
  });
}
