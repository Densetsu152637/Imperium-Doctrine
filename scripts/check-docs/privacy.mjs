// Docs privacy rules: committed learning holds no email address, secret or real home path; public entry docs also
// reject real home paths.
import { CONFIG } from './config.mjs';

// The home-path pattern captures the user segment for the placeholder check.
const HOME_PATH = /(?:\b[A-Za-z]:[\\/]+Users|\/mnt\/[A-Za-z]\/Users|(?:^|[\s(`'"])\/(?:Users|home))[\\/]+([^\\/\s`'")]+)/gi;
const PUBLIC_ENTRY_DOCS = new Set(['README.md', ...CONFIG.entryFiles]);

// [label, regex]
const PRIVACY_PATTERNS = [
  ['email address', /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g],
  ['home path', HOME_PATH],
  ['token-like secret', /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,})/g],
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/g],
];
const PLACEHOLDER_USERS = new Set(['user', 'username', 'you', 'me', 'example', 'public', 'default', 'runner']);

function isPlaceholderUser(user) {
  return /^[<$%{]/.test(user) || PLACEHOLDER_USERS.has(user.toLowerCase());
}

/** Report non-placeholder home paths in the public entry documents without quoting their contents. */
export function checkPublicHomePaths(ctx, file, text) {
  if (!PUBLIC_ENTRY_DOCS.has(file)) return;
  text.split('\n').forEach((line, i) => {
    const personalPath = Iterator.from(line.matchAll(HOME_PATH)).some(([, user]) => !isPlaceholderUser(user));
    if (personalPath) {
      ctx.add('error', file, i + 1, 'home path in public documentation: replace the account segment with a placeholder');
    }
  });
}

/** The kind of private data in one line of committed learning, or null. Placeholders and example domains pass. */
export function privacyFinding(line) {
  for (const [what, re] of PRIVACY_PATTERNS) {
    for (const m of String(line).matchAll(re)) {
      if (what === 'home path' && isPlaceholderUser(m[1])) continue;
      // An SSH remote such as git@github.com:org/repo names a service account, not a person.
      if (what === 'email address' && /^git@/i.test(m[0]) && line[m.index + m[0].length] === ':') continue;
      if (what === 'email address' && /@(?:[A-Za-z0-9-]+\.)*(?:example\.(?:com|org|net)|example|invalid|test|localhost)$/i.test(m[0])) continue;
      return what;
    }
  }
  return null;
}

/** Rule 13: privacy of committed learning. */
export function checkPrivacy(repo) {
  for (const f of CONFIG.privacyFiles) {
    if (!repo.has(f)) continue;
    repo.read(f).split('\n').forEach((line, i) => {
      if (line.includes(CONFIG.privacyMarker)) return;
      const hit = privacyFinding(line);
      if (hit) repo.add('error', f, i + 1, `${hit} in committed learning: redact it (learning/README.md) or mark a documented example with ${CONFIG.privacyMarker}`);
    });
  }
}
