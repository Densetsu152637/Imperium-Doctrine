// One notice per session when a newer Doctrine is installed than the one this session loaded. Local files only, no
// network. Silent when the loaded version is the newest, when either version is unknown, and after the first notice.
import fs from 'node:fs';
import path from 'node:path';
import { configDir, installedDoctrine } from '../../refresh.mjs';
import { dataDir } from './data-dir.mjs';
import { pluginRoot, safeSegment, str } from './hook-io.mjs';

const parts = (v) => (/^\d+(\.\d+)*$/.test(v) ? v.split('.').map(Number) : null);

/** True when numeric version `a` is older than `b`. */
export function older(a, b) {
  const [x, y] = [parts(a), parts(b)];
  if (!x || !y) return false;
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0);
  }
  return false;
}

/** The notice line for this prompt, or '' (the ordinary case). */
export function versionNotice(input, env = process.env) {
  try {
    const session = str(input.session_id);
    if (!session) return '';
    const loaded = String(JSON.parse(fs.readFileSync(path.join(pluginRoot(env), '.claude-plugin', 'plugin.json'), 'utf8')).version);
    const newest = installedDoctrine(configDir(env), str(input.cwd) || process.cwd())?.version;
    if (!newest || !older(loaded, newest)) return '';
    const mark = path.join(dataDir(env), 'version-notice', safeSegment(session));
    fs.mkdirSync(path.dirname(mark), { recursive: true });
    fs.writeFileSync(mark, newest, { flag: 'wx' });
    return `Doctrine ${loaded} is loaded and ${newest} is installed: run /doctrine:refresh to load it.`;
  } catch {
    return '';
  }
}
