// Command wrappers and shells the git guard looks through (env, sudo, bash -c, powershell -Command, eval, python -m
// ...). Each handler either unwraps to the inner command words or ends the analysis with findings.
import { D, limitDeny } from './findings.mjs';
import { PROCESS_SUBSTITUTION } from '../shell-parse.mjs';
import { analyzeGit } from './git-subcommands.mjs';
import { analyzeTool, isGuardedTool } from './tools.mjs';
import {
  CASE_FOLDED, COMMAND_OPTIONS, FIND_EXEC, PROGRAM_OPTIONS, PS_VALUE_OPTIONS, SHELL_VALUE_OPTIONS, VALUE_OPTIONS, endsInExtglob, loopBody, skipOptions,
} from './wrapper-options.mjs';

/** Nesting limit (shells, `eval`, `$( )`, wrappers that run a command line) and unwrap-step limit; past either the guard denies. */
const MAX_DEPTH = 5;
const MAX_UNWRAP_STEPS = 16;
const depthLimit = () => [limitDeny(`the command nests shells or wrappers more than ${MAX_DEPTH} levels deep (nesting limit)`)];
const stepLimit = () => [limitDeny(`the command chains more than ${MAX_UNWRAP_STEPS} wrappers before the command (unwrap-step limit)`)];

const SKIP_WORDS = ['{', '}', '!', 'if', 'then', 'else', 'elif', 'fi', 'do', 'done', 'while', 'until', 'nohup', 'command', 'builtin', 'setsid', 'noglob', 'call', 'busybox'];
const POSIX_SHELLS = ['bash', 'sh', 'zsh', 'dash', 'ksh', 'ash', 'fish', 'csh', 'tcsh'];
const ENV_ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/;
/** Git settings a subagent must not inject through the environment (they can retarget a push). */
const LEAF_GIT_ENV = /^GIT_(CONFIG|DIR|COMMON_DIR|WORK_TREE|SSH|PROXY|EXEC_PATH|ALTERNATE|EDITOR|SEQUENCE_EDITOR|EXTERNAL_DIFF|ASKPASS|TEMPLATE_DIR|PAGER)/i;
/**
 * Variables git reads as a command or a git setting (HOME and XDG_CONFIG_HOME choose its global config): exporting one
 * in a subagent's command could change what git runs.
 */
const LEAF_SENSITIVE_ENV = /^(GIT_\w*|EDITOR|VISUAL|PAGER|SSH_ASKPASS|HOME|XDG_CONFIG_HOME)$/i;
/**
 * Principle: a subagent's assignment of these names is denied wherever it stands (before any command, behind `env`,
 * alone), instead of tracking which command it reaches: a nested shell, `eval`, `find -exec` or a heredoc script can
 * hand it to a git process the guard never links back to the assignment.
 */
const LEAF_ASSIGN_DENY = /^(GIT_\w*|EDITOR|VISUAL|PAGER|SSH_ASKPASS)=/i;
const leafAssignDenied = (word) => LEAF_GIT_ENV.test(word) || LEAF_ASSIGN_DENY.test(word);
/**
 * A PowerShell environment path, which item cmdlets write through: `env:X`, `Env:\X`, `env:/X` or the provider form
 * `Microsoft.PowerShell.Core\Environment::X`, matched without case. (`$env:X` variables are handled apart: a read is fine.)
 */
const ENV_PREFIX = String.raw`(?:env:[\\/]?|(?:Microsoft\.PowerShell\.Core\\)?Environment::)`;
const ENV_DRIVE = new RegExp(`^${ENV_PREFIX}`, 'i');
/** A bare drive word (`env:`, `Env:\`, `env:/`, `Environment::`), as in `New-Item -Path env: -Name X`. */
const BARE_ENV_DRIVE = new RegExp(`^${ENV_PREFIX}$`, 'i');
/** The variable a word names or assigns: the drive prefix and braces dropped, then backslashes and quotes (bash drops them). */
const envName = (word) => String(word).replace(/^\$?\{?/, '').replace(new RegExp(`^${ENV_PREFIX}`, 'i'), '').replace(/\}/g, '').replace(/[\\'"]/g, '').split('=')[0];
/**
 * A `$env:X` or `${env:X}` variable in a word, with the assignment operator glued to it, if any (`$env:X='x'`,
 * `$env:X??='x'`, `$env:X+=1`). A comparison (`==` is not PowerShell; `-eq` is a separate word) is not an assignment.
 */
const ENV_VARIABLE = /\$\{?env:(\w+)\}?((?:\?\?|[+\-*/%])?=)?/i;
/** An assignment operator at the start of the next word (`=`, `='x'` when the parser glued the value, `+=`, `??=`, `%=`). */
const ASSIGN_OP = /^(\?\?|[+\-*/%])?=/;
/** Commands that change the current location (into the env: drive, items there are variables). */
const LOCATION_COMMANDS = new Set(['set-location', 'sl', 'cd', 'chdir', 'push-location', 'pushd']);
const isGitHead = (head) => head === 'git' || /^git-[a-z][a-z-]*$/.test(head);
/**
 * For a subagent, a command that exports a sensitive variable into the rest of the command line: `export`,
 * `declare -x` / `typeset -x`, `set -a` / `set -o allexport`, a PowerShell `$env:` or `env:` drive path, or a
 * bare assignment of one (`set -a` may export it).
 */
function leafExportFinding(w, head) {
  const args = w.slice(1);
  const deny = (what) => [D('leaf-push', `A subagent may not ${what} (git reads it as a command or a setting). Run git without it.`)];
  // `$env:X` / `${env:X}` only as an assignment target (`$env:X = v`, `$env:X+=v`, `$a = $env:X = v`); reading is fine.
  const assignsVariable = w.some((x, i) => {
    const m = ENV_VARIABLE.exec(x);
    return m && LEAF_SENSITIVE_ENV.test(envName(m[1])) && (!!m[2] || ASSIGN_OP.test(w[i + 1] ?? ''));
  });
  if (assignsVariable) return deny('set GIT_*, EDITOR, VISUAL, PAGER or SSH_ASKPASS through $env:');
  if (w.some((x) => ENV_DRIVE.test(x) && LEAF_SENSITIVE_ENV.test(envName(x)))) return deny('set GIT_*, EDITOR, VISUAL, PAGER or SSH_ASKPASS through env:');
  if (w.some((x) => BARE_ENV_DRIVE.test(x)) && w.some((x) => LEAF_SENSITIVE_ENV.test(envName(x)))) return deny('set GIT_*, EDITOR, VISUAL, PAGER or SSH_ASKPASS through env:');
  if (LOCATION_COMMANDS.has(head) && args.some((a) => BARE_ENV_DRIVE.test(a.replace(/^-\w+:?/, '')))) return deny('change location into the env: drive');
  const exporting = head === 'export' || (['declare', 'typeset', 'local'].includes(head) && args.some((a) => /^-[A-Za-z]*x/.test(a)));
  if (exporting && args.some((a) => !a.startsWith('-') && LEAF_SENSITIVE_ENV.test(envName(a)))) return deny(`${head} GIT_*, EDITOR, VISUAL, PAGER or SSH_ASKPASS`);
  if (head === 'set' && args.some((a) => /^-[A-Za-z]*a/.test(a) || a === 'allexport')) return deny('turn on allexport (set -a)');
  if (head === 'set' && args.some((a) => /^-[A-Za-z]*H/.test(a) || a === 'histexpand')) return deny('turn on history expansion (set -H)');
  return null;
}
const leafEnvDeny = (assign) => D('leaf-push', `A subagent may not set ${assign.split('=')[0]} (it can retarget git).`);
/**
 * A shell operand that may name the shell's own stdin (`bash /dev/stdin <<EOF` reads its script from the heredoc):
 * after `.`, `..` and repeated slashes are resolved, a last segment `stdin` or last two segments `fd/0`.
 */
function isStdinPath(word) {
  if (typeof word !== 'string' || !word || word.startsWith('-')) return false;
  // Decided on the tail, so relative, `..` and `~` spellings and a `cd` before the command all count.
  const segs = [];
  for (const s of word.split(/[\\/]+/)) {
    if (s === '' || s === '.') continue;
    if (s === '..' && segs.length && segs[segs.length - 1] !== '..') segs.pop();
    else segs.push(s);
  }
  const last = segs[segs.length - 1];
  return last === 'stdin' || (last === '0' && segs[segs.length - 2] === 'fd');
}
/** Words that end a compound command (`{ ...; }`, `( ... )`, loops, `if`, `case`): a heredoc on them feeds the commands inside. */
const GROUP_ENDS = new Set(['}', ')', 'done', 'fi', 'esac']);

/** Words that start a compound command, before which `coproc` may have a name. */
const COMPOUND_STARTS = new Set(['{', '(', '((', '[[', 'if', 'while', 'until', 'for', 'case', 'select']);

/** Lower-case command name without directory or .exe/.cmd/.bat/.com extension. */
export function baseName(word) {
  const w = String(word ?? '').replace(/^["']|["']$/g, '');
  const b = w.split(/[\\/]/).pop() ?? '';
  return b.toLowerCase().replace(/\.(exe|cmd|bat|com)$/, '');
}

function decodePsEncoded(b64) {
  try {
    return Buffer.from(String(b64), 'base64').toString('utf16le');
  } catch {
    return '';
  }
}

/**
 * What a `powershell`/`pwsh` command line runs: `{ script }` (-Command text, -EncodedCommand payload or the first
 * non-option words), `{ file: true }` (-File) or `{ stdin: true }` (`-Command -`, or no script: PowerShell then reads
 * its commands from a redirected stdin).
 */
function powershellScript(w) {
  for (let k = 1; k < w.length; k++) {
    const a = w[k].toLowerCase();
    if (!a.startsWith('-') && !a.startsWith('/')) return { script: w.slice(k).join(' ') };
    // -Command:'text' (and -c:text): the value is glued to the parameter name after a colon.
    const colon = a.indexOf(':');
    const glued = colon > 1 ? w[k].slice(colon + 1) : null;
    const name = (glued === null ? a : a.slice(0, colon)).replace(/^[-/]/, '');
    if (name && 'command'.startsWith(name)) {
      const script = [...(glued === null ? [] : [glued]), ...w.slice(k + 1)].join(' ');
      return script.trim() === '-' || !script.trim() ? { stdin: true } : { script };
    }
    if ('encodedcommand'.startsWith(name) || name === 'ec') return { script: decodePsEncoded(w[k + 1]) };
    if (name && PS_VALUE_OPTIONS.some((o) => o.startsWith(name))) k++;
    if (name === 'file' || name === 'f') return { file: true };
  }
  return { stdin: true };
}

/** What stands before the `=` of a compound assignment operator (`+=`, `??=`). */
const PS_OPERATOR_PART = /(?:[-+*/%]|\?\?)$/;

/** `s` after its leading type literals (`[int]`, `[List[string]]`, `[int[]]`, nested brackets balanced), or null when a bracket is unbalanced. */
function afterTypes(s) {
  let i = 0;
  while (s[i] === '[') {
    let depth = 0;
    do {
      if (s[i] === '[') depth++;
      else if (s[i] === ']') depth--;
      i++;
    } while (i < s.length && depth > 0);
    if (depth > 0) return null;
  }
  return s.slice(i);
}

/** A word of the target of a PowerShell assignment: `$x`, `[int]$x`, a bare type `[string]`, `$a,`, `,`, `$h.Key`. */
function isPsTarget(word) {
  const rest = afterTypes(word ?? '');
  if (rest === null || !word) return false;
  return rest.startsWith('$') || rest.startsWith(',') || (rest === '' && word.startsWith('['));
}

/**
 * Brackets of `s`, read on from `depth`: the depth after it, the first `=` (`at`, -1: none), whether that one stands
 * inside brackets (`inner`), and whether a `]` before it (`stray`) or anywhere (`strays`) closes none.
 */
function scanBrackets(s, depth) {
  const at = s.indexOf('=');
  let inner = false;
  let stray = false;
  let strays = false;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '[') depth++;
    else if (s[i] === ']' && depth) depth--;
    else if (s[i] === ']') {
      strays = true;
      stray ||= at < 0 || i < at;
    } else if (i === at) inner = depth > 0;
  }
  return { depth, at, inner, stray, strays };
}

/** The words after the `=` at position `at` of word `k`. */
const afterAssign = (w, k, at) => [w[k].slice(at + 1), ...w.slice(k + 1)].filter((x) => x !== '');

/**
 * The command words of a PowerShell assignment statement (`$x = git push`, `$r=git push`, `[int]$n += cmd`,
 * `[string] $x = cmd`, `$a, $b = cmd`, `$r[$i + 1] = cmd`, chained `$a = $b = cmd`): the words after the last
 * assignment operator, or `w` itself when it is not an assignment. An index may hold spaces. Brackets that never close or
 * hold a `=` come from quoted text (`$h['[']`): then the words are read again without them.
 */
function stripPsAssignment(w, brackets = true) {
  if (!isPsTarget(w[0])) return w;
  let depth = 0;
  for (let k = 0; k < w.length; k++) {
    const inside = depth > 0;
    const s = brackets ? scanBrackets(w[k], depth) : { depth: 0, at: w[k].indexOf('=') };
    if (s.inner) return stripPsAssignment(w, false);
    depth = s.depth;
    if (s.at >= 0) {
      const target = w[k].slice(0, s.at).replace(PS_OPERATOR_PART, '');
      if (inside || target === '' || isPsTarget(target)) return stripPsAssignment(afterAssign(w, k, s.at));
    }
    if (!inside && k > 0 && !isPsTarget(w[k]) && !w[k].endsWith(',')) return w;
  }
  return depth ? stripPsAssignment(w, false) : w;
}

/**
 * The value of an assignment whose target is not one readable word list: a hashtable entry (`@{ a = git push }`), or the
 * end of a target the parser split at a parenthesis or brace (`$r[($i)] = cmd`, `(...).Name = cmd`). Returns
 * { value, entry } or null. The value is analysed besides `w`, never instead: a program may take a word with `=`.
 */
function splitTargetValue(w) {
  let stray = false;
  for (let k = 0, depth = 0; k < w.length; k++) {
    const s = scanBrackets(w[k], depth);
    depth = s.depth;
    stray ||= s.stray;
    if (s.at < 0) continue;
    const entry = !stray && /^['\w][^[]*$/.test(w[0]) && (k === 0 || (k === 1 && ASSIGN_OP.test(w[1])));
    const program = !stray && /^(?:[\w~\\/]|\.{1,2}[\\/])[^[]*$/.test(w[0]);
    if (!program || entry) return { value: afterAssign(w, k, s.at), entry };
    // This `=` may be quoted text of a split target (`$r['[a]=b', '='] = cmd`): the assignment can still follow.
    stray ||= s.strays;
  }
  return null;
}

/** Findings for the first such value that can be a command; one that starts with an expression runs nothing itself. */
function splitTargetFindings(w, shell, analyze) {
  let value = w;
  for (let k = 0; k <= MAX_UNWRAP_STEPS; k++) {
    const v = value.length ? splitTargetValue(value) : null;
    if (!v) return [];
    value = stripPsAssignment(v.value);
    if (value.length && !isDynamicHead(value, shell)) return analyze(value);
  }
  return stepLimit();
}

/** A PowerShell word as written, with its quoted text emptied; unchanged when quotes cannot be paired with certainty. */
const withoutQuotedText = (raw) => (/@['"]|\$\(/.test(raw) ? raw : raw.replace(/`([^])|'[^']*'|"(?:[^"`]|`[^])*"/g, (m, c) => c ?? "''"));

/**
 * Whether a command may follow words taken for an expression: an assignment to a target the parser split whose value
 * does not start as an expression (`$`, a bracket, a quote or a number, which run nothing).
 */
function hidesAssignment(raw) {
  let w = stripPsAssignment(raw.map(withoutQuotedText));
  for (let k = 0; k <= MAX_UNWRAP_STEPS; k++) {
    const v = w.length ? splitTargetValue(w) : null;
    if (!v) return false;
    w = stripPsAssignment(v.value);
    if (!v.entry && w.length && !/^(?:['"$[]|-?\d)/.test(w[0])) return true;
  }
  return true;
}

const unwrap = (words) => ({ words });
const found = (findings) => ({ findings });
/** What a command reads: heredoc and here-string bodies (`stdin`) and whether a pipe feeds it (`piped`). */
const NO_IO = { stdin: [], piped: false };
const pipedShell = () => [limitDeny('a script piped into a shell on stdin is not analysed (pipe into a shell)')];
/** PowerShell common parameters that take a value (`-ErrorAction Stop`); the others (`-Verbose`) are switches. */
const PS_COMMON_VALUE = ['erroraction', 'warningaction', 'informationaction', 'progressaction', 'errorvariable', 'warningvariable', 'informationvariable', 'outvariable', 'outbuffer', 'pipelinevariable'];
/** Their documented aliases (not prefixes of the full names). */
const PS_COMMON_VALUE_ALIASES = new Set(['ea', 'wa', 'ia', 'infa', 'proga', 'ev', 'wv', 'iv', 'ov', 'ob', 'pv']);
/** The words of a PowerShell command line without its common parameters and their values. */
function withoutCommonParameters(args) {
  const out = [];
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    const m = /^-([A-Za-z]+)(:.*)?$/s.exec(a);
    if (!m) { out.push(a); continue; }
    const name = m[1].toLowerCase();
    if (/^-c/i.test(a) && '-command'.startsWith(`-${name}`)) { out.push(a); continue; }
    const takesValue = PS_COMMON_VALUE_ALIASES.has(name) || PS_COMMON_VALUE.some((p) => p.startsWith(name));
    if (m[2] === undefined && takesValue && args[k + 1] !== undefined) k++;
  }
  return out;
}
/** PowerShell operators: `$x -eq 'push'` is a comparison, not a command (a bare `$var args` does not invoke). */
const PS_OPERATOR = /^-[ci]?(eq|ne|gt|ge|lt|le|like|notlike|match|notmatch|contains|notcontains|in|notin|replace|split|join|is|isnot|as)$/i;

/** Whether a `}` closes text with a `{` and a later `,` or `..` (one scan per part, so a long run of `{` stays cheap). */
const hasBraceList = (word) => word.split('}').slice(0, -1).some((part) => part.includes('{') && /,|\.\./.test(part.slice(part.indexOf('{'))));
/** A glob or brace list in a command name (`g?t`, `{git,} push`): bash expands it, so the name is not known. */
const isPatternHead = (w0) => w0 !== '[' && w0 !== '[[' && (/[*?[]/.test(w0) || hasBraceList(w0));

/**
 * A command head built at run time: it holds an expansion (`$`; the parser leaves one for each command substitution),
 * a glob or a brace list.
 */
function isDynamicHead(w, shell) {
  if (!(w[0] === '' || w[0].includes('$') || isPatternHead(w[0]))) return false;
  return !(shell === 'powershell' && PS_OPERATOR.test(w[1] ?? ''));
}

/**
 * For a subagent a dynamic head is denied outright when it is a glob or brace list, or when its literal part starts
 * like a git command (`git-$S`, `gi${t}`): no ordinary command needs either, and the words after it cannot show a push.
 */
const leafDynamicHeadDenied = (w0) => isPatternHead(w0) || /^g/i.test(baseName(w0.replace(/\\/g, '')));
/** Static .NET types whose members only compute, or read and write files as the file cmdlets do. */
const PS_PLAIN_TYPES = new Set(`array bitconverter bool byte char cultureinfo collections.arraylist console convert datetime
  datetimeoffset decimal double float gc globalization.cultureinfo guid hashtable int int16 int32 int64 intptr io.directory
  io.file io.fileinfo io.path io.streamreader long math object ordered pscustomobject ref regex sbyte security.cryptography.md5
  security.cryptography.sha1 security.cryptography.sha256 short single string stringcomparer stringcomparison stringsplitoptions
  switch text.encoding text.regularexpressions.regex text.stringbuilder text.utf8encoding timespan uint uint32 uint64 uint16
  uri uint version void xml diagnostics.stopwatch`.split(/\s+/));
/** Types of which only these static members are plain: the others start programs or set what later programs read. */
const PS_PLAIN_MEMBERS = new Map([
  ['environment', /^(getenvironmentvariables?|expandenvironmentvariables|getfolderpath|getcommandlineargs|specialfolder|machinename|username|userdomainname|userprofile|processorcount|osversion|newline|tickcount|tickcount64|is64bit\w+|version|currentdirectory|systemdirectory)$/i],
  ['diagnostics.process', /^(getcurrentprocess|getprocess(es|byid|esbyname))$/i],
  ['management.automation.language.parser', /^parse(file|input)$/i],
]);
const psType = (name) => name.toLowerCase().replace(/^system\./, '').replace(/(\[,*\])+$/, '');
/**
 * Text that calls a command or member whose name is not literal: `& $x`, `& (...)`, `. $x`, `$o.$m()`, `$o."x"()`,
 * `$t::$m` and `% $m`. PowerShell also reads typographic quotes and dashes as the plain ones; a text with one never passes.
 */
const PS_DYNAMIC_CALL = [
  /(?<![>&])&(?!&)(?!\s*(?:\{|[\w.\\/:-]+(?=[\s;|)}]|$)|'[^'*?[{]*'(?=[\s;|)}]|$)|"[^"$*?[{]*"(?=[\s;|)}]|$)))/,
  /(?:^|[\s;{}(|&=,!])\.(?=\s*["'$(@[&<#])/,
  /(?<!\.)\.\s*["$(]/,
  /(?:\$[\w:.]+|[)}\]])\s*::\s*[^\w\s]/,
  /(?:(?<![\w$.])%|foreach-object)\s+(?!\s|\{|\d|-(?:begin|process|end)\s*\{)|\bforeach\s+(?![\s{(])|\|\s*foreach\s*\(/i,
  /[\u2013-\u2015\u2018-\u201f]/,
];
/**
 * Names that start a program, run text or a script block held in a value, define commands, or reach any .NET member by
 * reflection. Matched anywhere, strings included: a text that holds one gets no permission.
 */
const PS_RUNNERS = /invoke(?!-(?:webrequest|restmethod)\b)|scriptblock|\b(?:iex|icm|ii|icim|iwmi|start(?!-sleep\b)|saps|sajb|set-alias|new-alias|sal|nal|new-object|add-type|get-command|gcm|gettypes?|getmethods?|getmember|getconstructors?|getpropert(?:y|ies)|assembly|activator|createinstance|create|create(?:process|delegate)|shellexecute|startinfo|setenvironmentvariable|executioncontext|sessionstate|runspace\w*)\b|\b(?:function|alias):|\[(?:system\.)?(?:type|wmi|wmiclass|adsi|powershell|(?:management\.automation\.)?(?:powershell|psobject))\]/i;
const PS_STATIC = /(\[(?:[^[\]]|\[[^[\]]*\])*\]|\$[\w:.]+|[)}])\s*::\s*(\w*)/g;
/** Keywords and symbols after which `(` opens an expression or a condition, not a command argument. */
const PS_BEFORE_PAREN = /^(?:if|elseif|foreach|for|while|until|switch|param|return|catch|in|%|\?|select|where|sort|measure|group|echo|write|\W.*|\d.*)$/i;
const isStaticMember = (target, member) => {
  if (!target.startsWith('[')) return false;
  const type = psType(target.slice(1, -1));
  return PS_PLAIN_TYPES.has(type) || !!PS_PLAIN_MEMBERS.get(type)?.test(member);
};

/**
 * Whether PowerShell text holds nothing that could turn a value into a command: no call through a value, no name in
 * PS_RUNNERS, no static member outside the plain ones, and no guarded program given a computed argument. Then a
 * statement that starts with `$`, `[`, a number or a quote is an expression and runs no command.
 * @param {string} src the PowerShell text, as PowerShell reads it
 * @param {{ words: string[], raw: string[], open: boolean }[]} cmds its parsed commands
 */
export function isPlainPsText(src, cmds) {
  const text = src.replace(/`/g, '');
  if (PS_RUNNERS.test(text) || PS_DYNAMIC_CALL.some((re) => re.test(text))) return false;
  for (const [, target, member] of text.matchAll(PS_STATIC)) if (!isStaticMember(target, member)) return false;
  return cmds.every(({ words, raw, open, piped }) => {
    if (hidesAssignment(raw)) return false;
    const w = stripPsAssignment(words);
    if (!w.length) return true;
    const head = baseName(w[0]);
    if (isGitHead(head) || POSIX_SHELLS.includes(head) || PS_PROGRAMS.has(head) || isGuardedTool(head)) return !open && !raw.some((x) => x.includes('$(')) && !(piped && PS_PROGRAMS.has(head));
    return !open || PS_BEFORE_PAREN.test(head) || !/^[\w-]+(\.(exe|cmd|bat|com|ps1))?$/i.test(w[0]) || (head.includes('-') && !/\.\w+$/.test(w[0]));
  });
}
/** Programs that run a command given in their arguments. */
const PS_PROGRAMS = new Set(['powershell', 'pwsh', 'cmd', 'wsl', 'env', 'sudo', 'xargs', 'python', 'python3', 'py', 'runas', 'ssh']);

/** A cast or static member (`[int]`, `[Math]::Min`), an index (`[0].x`), a member chain after `)` (`.Matches[0].Value`). */
const PS_MEMBER_CHAIN = /^\.[A-Za-z_]\w*(?:\.\w+|\[[^[\]]*\])*$/;
function isPsExpression(w0, raw0) {
  if (w0 === '?' || /^['"]/.test(raw0 ?? '')) return true;
  const s = w0.replace(/^(?:\d+(?:\.\d+)?,)+/, '');
  if (s.startsWith('$') || PS_MEMBER_CHAIN.test(s)) return true;
  const m = /^\[((?:[^[\]]|\[[^[\]]*\])*)\](::)?/.exec(s);
  return !!m && (!!m[2] || !/^[A-Za-z]/.test(m[1]) || PS_PLAIN_TYPES.has(psType(m[1])));
}
/** An operator, comma or typed variable after an expression: what follows is an operand, not a command argument. */
const isPsOperand = (w0, next) => w0.endsWith(',') || /^(?:-(?:f|and|or|xor|band|bor|shl|shr)$|[-+*/%]$|,)/i.test(next ?? '') || (/^\[.*\]$/.test(w0) && /^\$/.test(next ?? ''));

const dynamicCommand = () => [limitDeny('the command name is built at run time ($..., $( ) or a backtick substitution) and its words would be a git finding or include push or --no-verify (dynamic command)')];
const procSubScript = () => [limitDeny('a script read from a process substitution (<(...)) is not analysed (process substitution)')];

/** Words that may stand before `git` and pass its arguments on unchanged. */
const PLAIN_PREFIX = /^(?:do|then|else|elif|if|while|until|!|\{|time|command|nohup|timeout|\d+[smhd]?)$/;
/** A word that is nothing but expansions (`$O`, `${a}$b`): it may be an option, or no word at all. */
const ONLY_EXPANSIONS = /^(?:\$(?:\w+|\{[^{}]*\})?)+$/;
/** A word the outer shell passes on as written: it expands nothing inside it. */
const STATIC_WORD = {
  bash: /^(?:'[^']*'|"(?:[^"\\$`]|\\[^])*"|[\w.:\/-]+)$/,
  powershell: /^(?:'(?:[^']|'')*'|"(?:[^"$`]|`[^]|"")*"|[\w.:\/-]+)$/,
};
/** The source text of `w` when `w` is the unchanged end of the parsed command, else null. */
function rawTail(w, io) {
  const from = io.raw ? io.words.length - w.length : -1;
  return from >= 0 && w.every((x, i) => x === io.words[from + i]) ? io.raw.slice(from) : null;
}

/**
 * Handlers keyed by command name, built once: (w, head, ctx, shell, depth, io) => { words } | { findings }.
 * `analyzeString(src, ctx, shell, depth)` analyses a nested command string and `analyzeWords(words, ctx, shell, depth)`
 * a nested command given as words.
 */
function createHandlers(analyzeString, analyzeWords) {
  const nested = (src, ctx, shell, depth, exact = false) => (depth < MAX_DEPTH ? analyzeString(src, ctx, shell, depth + 1, exact) : depthLimit());
  const nestedWords = (words, ctx, shell, depth, io) => (depth < MAX_DEPTH ? analyzeWords(words, ctx, shell, depth + 1, io) : depthLimit());
  // A shell that reads its script on stdin: a pipe is denied (its text is not known), heredoc and here-string bodies
  // are analysed as the script, in the shell's own dialect.
  const stdinScript = (io, ctx, dialect, depth) => (io.piped ? pipedShell() : io.stdin.flatMap((h) => {
    h.analysed = true;
    return nested(h.text, ctx, dialect, depth);
  }));
  /** Unwrap a wrapper whose options come first and whose value-taking options are listed in VALUE_OPTIONS[key]. */
  const optioned = (key, extra = 0) => (w) => unwrap(w.slice(skipOptions(w, 1, VALUE_OPTIONS[key], CASE_FOLDED.has(key)) + extra));

  const skip = optioned('none');
  const env = (w, head, ctx, shell, depth) => {
    let i = 1;
    while (i < w.length && (w[i].startsWith('-') || ENV_ASSIGN.test(w[i]))) {
      const a = w[i];
      if (ctx.isLeaf && ENV_ASSIGN.test(a) && leafAssignDenied(a)) return found([leafEnvDeny(a)]);
      // env -S "cmd args": the value is a command line.
      if (a === '--split-string') return found(nested(w.slice(i + 1).join(' '), ctx, shell, depth));
      if (a.startsWith('--split-string=')) return found(nested([a.slice('--split-string='.length), ...w.slice(i + 1)].join(' '), ctx, shell, depth));
      // -S, also clustered with flags that take no value (-vS, -iS) and with the value attached (-Sgit).
      const split = /^-[iv0]*S(.*)$/s.exec(a);
      if (split) return found(nested([split[1], ...w.slice(i + 1)].join(' ').trim(), ctx, shell, depth));
      i += VALUE_OPTIONS.env.has(a) ? 2 : 1;
    }
    return unwrap(w.slice(i));
  };
  // sh -c 'line' runs the line; sh FILE runs a script file (not analysed); sh, sh -s and sh - read the script on stdin.
  // A heredoc or here-string fed to a POSIX shell or `source` is analysed as a bash script whatever the operand is
  // (`bash $P <<EOF`, `bash "$(echo /dev/stdin)" <<EOF`, `bash -c "$CMD" <<EOF`): a dynamic operand may name stdin,
  // and analysing the body only ever finds real git commands.
  const stdinBodies = (io, ctx, depth) => io.stdin.flatMap((h) => {
    h.analysed = true;
    return nested(h.text, ctx, 'bash', depth);
  });
  const posixShell = (w, head, ctx, shell, depth, io) => {
    let fromStdin = true;
    for (let k = 1; k < w.length; k++) {
      const a = w[k];
      if (SHELL_VALUE_OPTIONS.has(a)) { k++; continue; }
      if (a.startsWith('-') && !a.startsWith('--') && a.includes('c')) {
        return found([...(w[k + 1] !== undefined ? nested(w[k + 1], ctx, 'bash', depth) : []), ...stdinBodies(io, ctx, depth)]);
      }
      if (/^-[^-]*s/.test(a)) break;
      if (a === '--' || a === '-') {
        if (w[k + 1] === PROCESS_SUBSTITUTION) return found(procSubScript());
        fromStdin = k + 1 >= w.length || isStdinPath(w[k + 1]);
        break;
      }
      if (a === PROCESS_SUBSTITUTION) return found(procSubScript());
      if (!a.startsWith('-') && !a.startsWith('+')) { fromStdin = isStdinPath(a); break; }
    }
    return found(fromStdin ? stdinScript(io, ctx, 'bash', depth) : stdinBodies(io, ctx, depth));
  };
  // source FILE / . FILE: a stdin path reads the script from the heredoc, a process substitution is not analysed;
  // anything else (a script file, PowerShell `. { block }`) unwraps to the words after it.
  const source = (w, head, ctx, shell, depth, io) => {
    const file = w[1] === '--' ? w[2] : w[1];
    if (file === PROCESS_SUBSTITUTION) return found(procSubScript());
    if (isStdinPath(file)) return found(stdinScript(io, ctx, 'bash', depth));
    const rest = w.slice(w[1] === '--' ? 2 : 1);
    if (io.stdin.length) return found([...stdinBodies(io, ctx, depth), ...(rest.length ? nestedWords(rest, ctx, shell, depth) : [])]);
    return unwrap(rest);
  };
  // su/script/flock: a command line given as the value of -c (also clustered, `--command=...`, `--command ...`).
  const commandOption = (key) => (w, head, ctx, shell, depth) => {
    const { shorts, longs } = COMMAND_OPTIONS[key];
    for (let k = 1; k < w.length; k++) {
      const a = w[k];
      if (longs.includes(a)) return found(w[k + 1] !== undefined ? nested(w[k + 1], ctx, 'bash', depth) : []);
      const eq = longs.find((l) => a.startsWith(`${l}=`));
      if (eq) return found(nested(a.slice(eq.length + 1), ctx, 'bash', depth));
      if (a.startsWith('-') && !a.startsWith('--') && [...shorts].some((c) => a.includes(c))) {
        return found(w[k + 1] !== undefined ? nested(w[k + 1], ctx, 'bash', depth) : []);
      }
    }
    return found([]);
  };
  // sudo [-s|-i|--shell|--login] 'command line': with exactly one word after the options sudo runs that word as a shell
  // command line, so it is analysed as one (once, one level deeper); otherwise the words are analysed as for plain sudo.
  const sudo = (w, head, ctx, shell, depth) => {
    const i = skipOptions(w, 1, VALUE_OPTIONS.sudo);
    const opts = w.slice(1, i);
    const viaShell = opts.some((o) => o === '--shell' || o === '--login' || (/^-[^-]/.test(o) && /[si]/.test(o)));
    if (!viaShell) return unwrap(w.slice(i));
    return w.length - i === 1 ? found(nested(w[i], ctx, 'bash', depth)) : unwrap(w.slice(i));
  };
  // chroot [options] NEWROOT command...
  const programAfter = (key) => (w) => unwrap(w.slice(skipOptions(w, 1, PROGRAM_OPTIONS[key]) + 1));
  // flock [options] FILE command... | flock [options] FILE -c 'command line' | flock -c 'command line' FILE: flock's own
  // options come first, then the lock file; -c / --command count only there (a later -c belongs to the command).
  const flock = (w, head, ctx, shell, depth) => {
    const line = (src) => found(src === undefined ? [] : nested(src, ctx, 'bash', depth));
    let i = 1;
    while (i < w.length && w[i].startsWith('-')) {
      const a = w[i];
      if (a === '--command') return line(w[i + 1]);
      if (a.startsWith('--command=')) return line(a.slice('--command='.length));
      if (!a.startsWith('--') && a.endsWith('c')) return line(w[i + 1]);
      i += PROGRAM_OPTIONS.flock.has(a) ? 2 : 1;
    }
    const j = i + 1;
    if (w[j] === '-c' || w[j] === '--command') return line(w[j + 1]);
    if (w[j]?.startsWith('--command=')) return line(w[j].slice('--command='.length));
    return unwrap(w.slice(j));
  };
  // watch [options] command...: run through sh -c.
  const watch = (w, head, ctx, shell, depth) => found(nested(w.slice(skipOptions(w, 1, PROGRAM_OPTIONS.watch)).join(' '), ctx, 'bash', depth));
  // Invoke-Command [-ScriptBlock] { script }: the script block is a command line.
  const invokeCommand = (w, head, ctx, shell, depth) => {
    const text = w.slice(1).join(' ');
    const open = text.indexOf('{');
    return found(open < 0 ? [] : nested(text.slice(open + 1).replace(/\}\s*$/, ''), ctx, 'powershell', depth));
  };
  const cmd = (w, head, ctx, shell, depth) => {
    // /c or /k, with the command attached (/cgit push -f) or in the following words.
    const k = w.findIndex((a, idx) => idx > 0 && /^\/[ck]/i.test(a));
    if (k <= 0) return found([]);
    // cmd removes the escape character ^ before the command runs.
    const line = [w[k].slice(2), ...w.slice(k + 1)].filter(Boolean).join(' ').replace(/\^(.?)/gs, '$1');
    return found(nested(line.replace(/^"(.*)"$/s, '$1'), ctx, 'bash', depth));
  };
  // runas [/options] "command line"
  const runas = (w, head, ctx, shell, depth) => {
    const k = w.findIndex((a, idx) => idx > 0 && !a.startsWith('/'));
    return found(k > 0 ? nested(w.slice(k).join(' '), ctx, 'bash', depth) : []);
  };
  // find ... -exec command args ; (or +): each command is analysed as its own command.
  const find = (w, head, ctx, shell, depth, io) => {
    const out = [];
    for (let k = 1; k < w.length; k++) {
      if (!FIND_EXEC.has(w[k])) continue;
      let e = k + 1;
      while (e < w.length && w[e] !== ';' && w[e] !== '+') e++;
      out.push(...nestedWords(w.slice(k + 1, e), ctx, shell, depth, { ...NO_IO, glued: io.glued && e === w.length }));
      k = e;
    }
    return found(out);
  };
  const powershell = (w, head, ctx, shell, depth, io) => {
    const run = powershellScript(w);
    if (run.script !== undefined) return found(nested(run.script, ctx, 'powershell', depth, !!rawTail(w, io)?.slice(1).every((r) => STATIC_WORD[shell].test(r))));
    return found(run.stdin ? stdinScript(io, ctx, 'powershell', depth) : []);
  };
  // eval / Invoke-Expression [-Command] 'line' (the parameter name may be any prefix of -Command, its value may be
  // glued on after a colon: -Command:'line'). `'line' | iex` runs piped text, which is not known: denied.
  const evalLike = (w, head, ctx, shell, depth, io) => {
    // Invoke-Expression: common parameters (-Verbose, -ErrorAction Stop, ...) are set aside and the -Command name
    // (or -Command:value) is dropped, wherever they stand. Piped with no script left, the piped text is the script.
    let args = head === 'eval' ? w.slice(1) : withoutCommonParameters(w.slice(1));
    if (head !== 'eval') {
      const k = args.findIndex((x) => { const m = /^(-c[a-z]*)(?::.*)?$/is.exec(x); return m && '-command'.startsWith(m[1].toLowerCase()); });
      if (k >= 0) {
        const colon = args[k].indexOf(':');
        args = [...args.slice(0, k), ...(colon < 0 ? [] : [args[k].slice(colon + 1)]), ...args.slice(k + 1)];
      }
    }
    if (!args.join('').trim() && io.piped) return found(pipedShell());
    return found(nested(args.join(' '), ctx, shell, depth));
  };
  // function NAME { body } (bash and PowerShell): the body runs when the function is called, so it is analysed.
  const fn = (w) => unwrap(w.slice(2));
  // for NAME do command, for ((...)) { command: the body starts in the same words (otherwise it is a command of its own).
  const loop = (w) => {
    const body = loopBody(w, 0);
    return body < 0 ? found([]) : unwrap(w.slice(body));
  };
  // trap [-lpP] [--] 'command line' SIGNAL...: the shell runs the line later. Words that are only expansions may be
  // options or empty, so the line may also be the word after them.
  const trap = (w, head, ctx, shell, depth) => {
    if (shell !== 'bash') return found([]);
    const out = [];
    let options = true;
    for (const word of w.slice(1)) {
      if (options && word.startsWith('-')) {
        options = word !== '--';
        continue;
      }
      out.push(...nested(word, ctx, 'bash', depth));
      if (!ONLY_EXPANSIONS.test(word)) break;
    }
    return found(out);
  };
  // coproc [NAME] command: a NAME may stand only before a compound command. jobs -x runs the words after it.
  const coproc = (w) => unwrap(w.slice(COMPOUND_STARTS.has(w[2]) ? 2 : 1));
  const jobs = (w) => {
    const i = skipOptions(w, 1, VALUE_OPTIONS.none);
    if (w.slice(1, i).some((o) => /^-\w*x|\$/.test(o))) return unwrap(w.slice(i));
    return w[i]?.includes('$') ? unwrap(w.slice(i + 1)) : found([]);
  };
  // fc (without -l) runs a command of the history list and history -s adds one: the text it runs is not known.
  const historyRun = (w, head, ctx, shell) => {
    const runs = head === 'fc' ? !w.slice(1).some((a) => /^-\w*l/.test(a)) : w.slice(1).some((a) => /^-\w*s|\$/.test(a));
    return found(ctx.isLeaf && shell === 'bash' && runs && !/\W/.test(w[0]) ? [limitDeny('fc and history -s run text from the history list, which is not analysed (history command)')] : []);
  };
  const git = (w, head, ctx, shell, depth, io) => {
    const raw = shell === 'bash' && ctx.isLeaf && !io.nameref?.() ? rawTail(w, io) : null;
    // A wrapper that is not listed may split or rebuild the words (`wsl`, `xargs -I`).
    const before = raw ? io.words.slice(0, io.words.length - w.length) : [];
    const prefix = /^(?:for|select)$/.test(before[0]) ? before.slice(loopBody(before, 0)) : before;
    const direct = raw && /(^|\/)git(\.exe)?$/.test(w[0]) && prefix.every((x) => PLAIN_PREFIX.test(x));
    return found(analyzeGit(w.slice(1), direct ? { ...ctx, rawArgs: raw.slice(1) } : ctx));
  };

  const handlers = new Map();
  for (const n of SKIP_WORDS) handlers.set(n, skip);
  for (const n of POSIX_SHELLS) handlers.set(n, posixShell);
  for (const n of ['nice', 'ionice', 'xargs', 'stdbuf', 'wsl']) handlers.set(n, optioned(n));
  handlers.set('timeout', optioned('timeout', 1));
  for (const n of ['sudo', 'doas']) handlers.set(n, sudo);
  for (const n of ['time', 'exec']) handlers.set(n, optioned(n));
  for (const n of ['powershell', 'pwsh']) handlers.set(n, powershell);
  for (const n of ['eval', 'invoke-expression', 'iex']) handlers.set(n, evalLike);
  handlers.set('env', env);
  for (const n of ['su', 'script']) handlers.set(n, commandOption(n));
  handlers.set('flock', flock);
  handlers.set('chroot', programAfter('chroot'));
  handlers.set('watch', watch);
  for (const n of ['invoke-command', 'icm']) handlers.set(n, invokeCommand);
  handlers.set('runas', runas);
  handlers.set('find', find);
  handlers.set('cmd', cmd);
  handlers.set('function', fn);
  for (const n of ['for', 'select']) handlers.set(n, loop);
  handlers.set('trap', trap);
  handlers.set('coproc', coproc);
  handlers.set('jobs', jobs);
  for (const n of ['fc', 'history']) handlers.set(n, historyRun);
  for (const n of ['source', '.']) handlers.set(n, source);
  handlers.set('git', git);
  return handlers;
}

// python -m twine upload ...: analyse the module as the command.
const PYTHON_RE = /^(python[0-9.]*|py)$/;
const python = (w) => {
  const m = w.indexOf('-m');
  return m > 0 && w[m + 1] ? unwrap(w.slice(m + 1)) : found([]);
};
const tool = (w, head, ctx) => found(analyzeTool(head, w.slice(1), ctx));

/**
 * The command-word analyser, with its handler table built once.
 * @param {(src: string, ctx: object, shell: string, depth: number) => object[]} analyzeString nested-string analyser
 * @returns {(words: string[], ctx: object, shell: string, depth: number, io?: { stdin: { text: string }[], piped: boolean }) => object[]}
 *   findings for one command's words; `io` is what the command reads on stdin
 */
export function createWordAnalyzer(analyzeString) {
  let analyzeWords = null;
  const handlers = createHandlers(analyzeString, (...a) => analyzeWords(...a));
  // The dashed form of a git command (`git-push`, `/usr/lib/git-core/git-send-pack`) is that git subcommand.
  const dashedGit = (w, head, ctx) => found(analyzeGit([head.slice(4), ...w.slice(1)], ctx));
  const handlerFor = (head) => handlers.get(head) ?? (PYTHON_RE.test(head) ? python : /^git-[a-z][a-z-]*$/.test(head) ? dashedGit : tool);
  analyzeWords = (words, ctx, shell, depth, io = NO_IO) => {
    // A heredoc or here-string on a compound command (`{ bash; } <<EOF`, `(sh) <<EOF`, `... done <<EOF`) feeds the
    // commands inside it, which may be a shell: its body is analysed as a script.
    if (io.stdin.length && GROUP_ENDS.has(words[0])) {
      const inner = io.stdin.flatMap((h) => {
        h.analysed = true;
        return depth < MAX_DEPTH ? analyzeString(h.text, ctx, 'bash', depth + 1) : depthLimit();
      });
      return [...inner, ...analyzeWords(words, ctx, shell, depth)];
    }
    const psEnv = ctx.isLeaf && shell === 'powershell' ? leafExportFinding(words, '') : null;
    if (psEnv) return psEnv;
    let w = shell === 'powershell' ? stripPsAssignment(words) : [...words];
    const extra = shell === 'powershell'
      ? splitTargetFindings(w, shell, (value) => (depth < MAX_DEPTH ? analyzeWords(value, ctx, shell, depth + 1, io) : depthLimit())) : [];
    // Whether an environment assignment (`VAR=x git`, `env VAR=x git`, `sudo VAR=x git`) precedes the command.
    let assigned = false;
    for (let guard = 0; guard < MAX_UNWRAP_STEPS && w.length; guard++) {
      const shifted = [];
      while (w.length && ENV_ASSIGN.test(w[0])) {
        if (ctx.isLeaf && leafAssignDenied(w[0])) return [...extra, leafEnvDeny(w[0])];
        shifted.push(w.shift());
        assigned = true;
      }
      if (!w.length) {
        const sensitive = shifted.find((a) => LEAF_SENSITIVE_ENV.test(envName(a)));
        if (ctx.isLeaf && sensitive) return [...extra, leafEnvDeny(sensitive)];
        break;
      }
      // A brace touching the command (`&{git push -f}`) hides the head: split it off (a brace list `{git,}` is a pattern).
      if (w[0].length > 1 && w[0].startsWith('{') && !isPatternHead(w[0])) {
        w = ['{', w[0].slice(1), ...w.slice(1)];
        const last = w.length - 1;
        if (last > 1 && w[last].length > 1 && w[last].endsWith('}')) w[last] = w[last].slice(0, -1);
      }
      // A command name built at run time (`$GIT`, `${g}t`, `$(which git)`, a backtick substitution) is not known.
      // When its words would be a finding as git arguments or as a command, or include push or --no-verify, the guard
      // fails closed. The words are analysed one level deeper, so a run of dynamic heads reaches the nesting limit (deny)
      // instead of recursing once per word. The one word of a `case` pattern (`*)`, `+([0-9]))`) names no command.
      const inPattern = io.pattern && w.length === 1;
      if (ctx.isLeaf && shell === 'bash' && w.length === 1 && !inPattern && endsInExtglob(w, io.glued)) return [...extra, ...dynamicCommand()];
      if (isDynamicHead(w, shell)) {
        // PowerShell: in a plain text an expression is not a command name, and `?` is Where-Object.
        const expression = shell === 'powershell' && ctx.isLeaf && isPsExpression(w[0], rawTail(w, io)?.[0]) && !!io.plainPs?.();
        if (ctx.isLeaf && !expression && !inPattern && leafDynamicHeadDenied(w[0])) return [...extra, ...dynamicCommand()];
        const rest = expression && isPsOperand(w[0], w[1]) ? [] : w.slice(1);
        const named = w.slice(1).some((x) => /^(push|--no-verify)$/i.test(x.replace(/["'\\]/g, '')));
        if (named || analyzeGit(rest, { ...ctx, probe: true }).length) return [...extra, ...dynamicCommand()];
        if (rest.length && (depth < MAX_DEPTH ? analyzeWords(rest, ctx, shell, depth + 1, io) : depthLimit()).length) return [...extra, ...dynamicCommand()];
      }
      const head = baseName(w[0]);
      // Bash drops a backslash before an ordinary character (`gi\t` is git); the parser keeps it for Windows paths. When
      // the name without backslashes is another command, that reading is analysed too and its findings count.
      const bare = w[0].replace(/\\/g, '');
      if (shell === 'bash' && bare !== w[0] && baseName(bare) !== head) {
        extra.push(...(depth < MAX_DEPTH ? analyzeWords([bare, ...w.slice(1)], ctx, shell, depth + 1, io) : depthLimit()));
      }
      if (ctx.isLeaf) {
        const exported = leafExportFinding(w, head);
        if (exported) return [...extra, ...exported];
        // Any environment assignment on a subagent's git command is denied: git reads many variables as commands or
        // settings (GIT_EDITOR, EDITOR, GIT_EXTERNAL_DIFF, HOME for its config, ...), and the list is open-ended.
        if (assigned && isGitHead(head)) return [...extra, D('leaf-push', 'A subagent may not set environment variables on a git command (git reads many as commands or settings). Run git without them.')];
      }
      const step = handlerFor(head)(w, head, ctx, shell, depth, io);
      if (!step.words) return [...extra, ...step.findings];
      // Words a wrapper consumed (`env A=1`, `sudo A=1`) may hold assignments for the command it runs.
      const consumed = w.slice(0, Math.max(0, w.length - step.words.length));
      const sensitive = ctx.isLeaf && consumed.find((x) => ENV_ASSIGN.test(x) && leafAssignDenied(x));
      if (sensitive) return [...extra, leafEnvDeny(sensitive)];
      if (consumed.some((x) => ENV_ASSIGN.test(x))) assigned = true;
      w = step.words;
    }
    // Out of steps with words left: the command was not reached, so the guard fails closed.
    return [...extra, ...(w.length ? stepLimit() : [])];
  };
  return analyzeWords;
}
