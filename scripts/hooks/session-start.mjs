#!/usr/bin/env node
// SessionStart: main session only. Injects the selected root personality, voice strength, a root-only note and
// the lesson-candidates path. Silent for subagents (agent_id present). Without a valid selection it still
// injects the candidates-path note. Fails open.
import fs from 'node:fs';
import path from 'node:path';
import {
  candidatesPath, dataDir, isMain, isSubagent, pluginRoot, runHook, str,
} from './lib/hook-io.mjs';

export const MAX_CHARS = 9000;
const NOT_PERSONALITY = new Set(['catalogue.md', 'voice.md']);

/** Returns { file, name } for a valid selection, { invalid: name } for a bad one, or null when nothing is selected. */
export function selectPersonality(env = process.env) {
  let raw = str(env.CLAUDE_PLUGIN_OPTION_PERSONALITY).trim();
  if (!raw) {
    try {
      const t = fs.readFileSync(path.join(dataDir(env), 'personality.txt'), 'utf8').replace(/^\uFEFF/, '');
      raw = (t.split(/\r?\n/).find((l) => l.trim()) ?? '').trim().replace(/^Personality:\s*/i, '');
    } catch {
      raw = '';
    }
  }
  if (!raw) return null;
  if (!/^[a-z0-9_]+\.md$/.test(raw) || NOT_PERSONALITY.has(raw)) return { invalid: raw };
  const file = path.join(pluginRoot(env), 'personalities', raw);
  try {
    if (!fs.statSync(file).isFile()) return { invalid: raw };
  } catch {
    return { invalid: raw };
  }
  return { file, name: raw };
}

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8').replace(/^﻿/, '').split(/\r?\n/).join('\n').trim();
  } catch {
    return '';
  }
}

export function buildContext(env = process.env) {
  const note = `Imperium Doctrine lesson candidates file (user-local, written by hooks): ${candidatesPath(env)}`;
  const sel = selectPersonality(env);
  if (!sel?.file) {
    const invalid = sel?.invalid ? ` The configured personality "${sel.invalid}" is not a file in the plugin's personalities/ directory, so none is loaded.` : '';
    return `${note}${invalid}`;
  }
  const root = pluginRoot(env);
  const voice = readText(path.join(root, 'personalities', 'voice.md'));
  const head = `Root-only personality (selected: ${sel.name}). It governs your user-facing conversational tone only. Never pass it to subagents, briefs or deliverables.`;
  const tail = `\n\n${note}`;
  let persona = readText(sel.file);
  const fixed = head.length + tail.length + voice.length + 40;
  if (fixed + persona.length > MAX_CHARS) persona = persona.slice(0, Math.max(0, MAX_CHARS - fixed));
  const parts = [head, persona];
  if (voice) parts.push(voice);
  return parts.join('\n\n') + tail;
}

export function handle(input, env = process.env) {
  if (isSubagent(input)) return null;
  const ev = str(input.hook_event_name);
  if (ev && ev !== 'SessionStart') return null;
  return { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: buildContext(env) } };
}

if (isMain(import.meta.url)) await runHook('session-start', handle);
