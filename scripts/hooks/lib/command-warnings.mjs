// Warnings about a shell command before it runs; they never block. A write to a fixed name directly in /tmp (other
// sessions share it).
import { str } from './hook-io.mjs';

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

/** The warnings for a PreToolUse shell call; [] in the ordinary case and on any failure. */
export function commandWarnings(input) {
  const command = str(input.tool_input?.command);
  const warnings = [];
  if (!command) return warnings;
  try {
    const file = fixedTmpWrite(command);
    if (file) warnings.push(`This command writes ${file}, a fixed name in the shared /tmp that another session can overwrite. Use your session's own scratch folder, or mktemp. The call is unchanged.`);
  } catch { /* advisory only */ }
  return warnings;
}
