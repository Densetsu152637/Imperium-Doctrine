// Helpers shared by the adapters that turn an agent profile into a host's own agent file (DCT-XHOST XH6, XH7).
export const TIER_NAMES = ['economy', 'specialist', 'frontier'];
const ROOT_VAR = '${CLAUDE_PLUGIN_ROOT}/';

/** The body of an agent file, after its frontmatter, with plugin-root links turned into package-relative paths. */
export function agentBody(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
  return lines.slice(end + 1).join('\n').split(ROOT_VAR).join('').trim();
}
