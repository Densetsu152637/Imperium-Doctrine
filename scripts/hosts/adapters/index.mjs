// Per-host generated files (DCT-XHOST). `adapterFiles(host, contents)` returns [path, text] pairs to add to the package;
// `contents` maps the selected repository paths to their bytes. The Codex and Antigravity adapters (XH6, XH7) add their
// manifests and agent files here; the skill stubs apply to every host whose skill roots differ from `skills`.
import { skillStubs } from './skill-stubs.mjs';

export function adapterFiles(host, contents) {
  return [...skillStubs(host, contents)];
}
