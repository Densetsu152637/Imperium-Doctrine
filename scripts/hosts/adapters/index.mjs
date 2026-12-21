// Per-host generated files (DCT-XHOST). `adapterFiles(host, contents)` returns [path, text] pairs to add to the package;
// `contents` maps the selected repository paths to their bytes. The Codex and Antigravity adapters (XH6, XH7) add their
// manifests and agent files here; the skill stubs apply to every host whose skill roots differ from `skills`.
import { codexFiles } from './codex.mjs';
import { skillStubs } from './skill-stubs.mjs';

export function adapterFiles(host, contents, opts = {}) {
  return [...skillStubs(host, contents), ...(host.id === 'codex' ? codexFiles(host, contents, opts) : [])];
}
