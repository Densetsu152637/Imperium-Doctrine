// Best-effort git, publish and infrastructure command analysis for the git guard. See hooks/README.md for the rule
// list. The rules live in git-rules/: specs (option tables), git-state (repository queries), git-subcommands,
// tools (publish and infrastructure commands) and wrappers (shells and command wrappers).
import { limitDeny } from './git-rules/findings.mjs';
import { parseCommands } from './shell-parse.mjs';
import { createWordAnalyzer, baseName } from './git-rules/wrappers.mjs';

export { headIsAncestorOf, headIsPushed, refIsTag } from './git-rules/git-state.mjs';
export { baseName };

const MAX_COMMAND_CHARS = 1000000;

// Resolved once: the analyser holds the handler table and recurses into nested command strings through analyzeString.
const analyzeWords = createWordAnalyzer((src, ctx, shell, depth) => analyzeString(src, ctx, shell, depth));

/** Findings for every simple command of `src`; each command's stdin (heredoc, here-string, pipe) goes with it. */
const analyzeString = (src, ctx, shell, depth) =>
  parseCommands(src, { shell }).flatMap(({ words, stdin, piped }) => analyzeWords(words, ctx, shell, depth, { stdin, piped }));

/**
 * Evaluate a shell command line.
 * @param {string} command the command line
 * @param {{ shell?: 'bash' | 'powershell', isLeaf?: boolean, cwd?: string, headIsPushed?: Function, intakeMessage?: string }} [ctx]
 *   evaluation context
 * @returns {{ level: 'deny' | 'ask', rule: string, message: string } | null} the strongest finding, or null
 */
export function evaluateGitCommand(command, ctx = {}) {
  const text = String(command ?? '');
  if (!text) return null;
  if (text.length > MAX_COMMAND_CHARS) return limitDeny(`the command is longer than ${MAX_COMMAND_CHARS} characters (size limit)`);
  const findings = analyzeString(text, ctx, ctx.shell === 'powershell' ? 'powershell' : 'bash', 0);
  return findings.find((f) => f.level === 'deny') ?? findings.find((f) => f.level === 'ask') ?? null;
}
