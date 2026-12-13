#!/usr/bin/env node
// Prints the newest installed Doctrine's session-start context (persona, root workflow,
// instructions note, skills index) so a running session can take it in after a plugin update,
// without a restart. Used by /doctrine:refresh.
//
//   node scripts/refresh.mjs [session-id]
//
// The newest install comes from <config>/plugins/installed_plugins.json, not from this file's own
// plugin root: a session keeps the root it started with, so this script may be an older copy.
// Options (workflowDir, personality) come from <config>/settings.json, as the host would pass them.
// The loader runs as a `resume`, which resets the intake gate: root reads the delegation default
// again before editing, as after any context change.

import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const PLUGIN_KEY = 'doctrine@imperium-doctrine';

const readJson = (path) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
};

/** The config folder: CLAUDE_CONFIG_DIR, else ~/.claude. */
export function configDir(env = process.env) {
  const dir = typeof env.CLAUDE_CONFIG_DIR === 'string' && env.CLAUDE_CONFIG_DIR.trim();
  return dir ? resolve(dir) : join(homedir(), '.claude');
}

/** { installPath, version } of the installed Doctrine plugin, or null. */
export function installedDoctrine(config) {
  const installed = readJson(join(config, 'plugins', 'installed_plugins.json'));
  const entries = installed?.plugins?.[PLUGIN_KEY] ?? installed?.[PLUGIN_KEY];
  const list = Array.isArray(entries) ? entries : entries ? [entries] : [];
  const entry = list.find((e) => e && typeof e.installPath === 'string' && existsSync(e.installPath));
  return entry ? { installPath: entry.installPath, version: String(entry.version ?? 'unknown') } : null;
}

/** The plugin's options from settings.json, as CLAUDE_PLUGIN_OPTION_* variables. */
export function optionEnv(config) {
  const options = readJson(join(config, 'settings.json'))?.pluginConfigs?.[PLUGIN_KEY]?.options ?? {};
  const out = {};
  for (const [key, value] of Object.entries(options)) {
    if (typeof value === 'string') out[`CLAUDE_PLUGIN_OPTION_${key.toUpperCase()}`] = value;
  }
  return out;
}

export async function refresh(sessionId, env = process.env) {
  const config = configDir(env);
  const doctrine = installedDoctrine(config);
  if (!doctrine) {
    return `Doctrine refresh: no installed ${PLUGIN_KEY} found in ${join(config, 'plugins', 'installed_plugins.json')}. Nothing loaded.`;
  }
  const loaderEnv = { ...env, ...optionEnv(config), CLAUDE_PLUGIN_ROOT: doctrine.installPath };
  const loader = await import(pathToFileURL(join(doctrine.installPath, 'scripts', 'hooks', 'session-start.mjs')).href);
  const out = loader.handle({ hook_event_name: 'SessionStart', source: 'resume', session_id: sessionId || '' }, loaderEnv);
  const text = out?.hookSpecificOutput?.additionalContext ?? '';
  const started = typeof env.CLAUDE_PLUGIN_ROOT === 'string' ? env.CLAUDE_PLUGIN_ROOT : '';
  const head = [
    `Doctrine refreshed to ${doctrine.version} from ${doctrine.installPath}.`,
    'This text supersedes every earlier Doctrine workflow, skills index and persona text in this conversation; reread any owner section you hold from before.',
    'Intake is reset: read the delegation default again before editing.',
    'Until the session restarts, hooks and agent definitions stay the version the session started with, and the Skill tool may serve that version:',
    `for a Doctrine skill, Read ${join(doctrine.installPath, 'skills', '<name>', 'SKILL.md')} (and the files it links) instead of the Skill tool.`,
    started && !resolve(started).startsWith(resolve(doctrine.installPath)) ? `This session started with ${started}.` : '',
  ].filter(Boolean);
  return `${head.join('\n')}\n\n${text}`.trim();
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.stdout.write(`${await refresh(process.argv[2])}\n`);
}
