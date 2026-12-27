// The hooks' way to build-record.mjs: only a shell command that matches loads it.
const NAMES_BUILD_FOLDER = /CARGO_(?:BUILD_)?(?:TARGET|BUILD)_DIR|target-dir|build\.build-dir|\b[cg]?make\b|\bctest\b|\bninja\b/i;

/** Note the build folder a command names, before and after it runs, for scripts/build-folders.mjs. */
export async function noteBuildFolder(input, env) {
  const command = input.tool_input?.command;
  if (!['Bash', 'PowerShell'].includes(input.tool_name) || typeof command !== 'string') return;
  const inherited = /\bcargo\b/i.test(command) && Object.keys(env ?? {}).some((name) => /^CARGO_(?:BUILD_)?(?:TARGET|BUILD)_DIR$/i.test(name));
  if (!inherited && !NAMES_BUILD_FOLDER.test(command)) return;
  try {
    (await import('./build-record.mjs')).recordCommand(input, env);
  } catch { /* never a reason to refuse the command: without a record the folder is only kept */ }
}
