// The one entry in the user's global Git configuration, as text operations. Text is handled as latin1, one character
// per byte, so that every byte the user wrote survives.

const toBytes = (text) => Buffer.from(text, 'utf8').toString('latin1');
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A value in Git's configuration syntax. */
export const quoteValue = (value) => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/** What install adds, exactly. */
export const renderEntry = (includePath) => `[include]\n\tpath = ${quoteValue(includePath)}\n`;

/** @returns {{text: string, addedNewline: boolean}} the text with the entry at its end */
export function addEntry(text, includePath) {
  const addedNewline = text !== '' && !text.endsWith('\n');
  return { text: `${text}${addedNewline ? '\n' : ''}${toBytes(renderEntry(includePath))}`, addedNewline };
}

/** True when what follows still belongs to the section above it, for example a second include path Git put there. */
function continuesSection(rest) {
  const next = rest.split('\n').map((line) => line.trim()).find((line) => line !== '' && !/^[#;]/.test(line));
  return next !== undefined && !next.startsWith('[');
}

/**
 * Take the entry out. Lines that others added to the same section keep their header.
 * @param {string} text
 * @param {string} includePath
 * @param {boolean} addedNewline whether install had to end the user's last line first
 * @returns {string|null} null when the entry is not there
 */
export function removeEntry(text, includePath, addedNewline) {
  const line = `[ \\t]*path[ \\t]*=[ \\t]*${escapeRegExp(toBytes(quoteValue(includePath)))}[ \\t]*(?:\\r?\\n|$)`;
  const whole = new RegExp(`(^|\\n)\\[include\\][ \\t]*\\r?\\n${line}`).exec(text);
  if (whole) {
    const start = whole.index + whole[1].length;
    const before = text.slice(0, start);
    const after = text.slice(whole.index + whole[0].length);
    if (continuesSection(after)) return `${before}${/^\[include\][ \t]*\r?\n/.exec(text.slice(start))[0]}${after}`;
    return addedNewline && after === '' ? before.replace(/\n$/, '') : `${before}${after}`;
  }
  const alone = new RegExp(`(^|\\n)${line}`).exec(text);
  return alone ? `${text.slice(0, alone.index + alone[1].length)}${text.slice(alone.index + alone[0].length)}` : null;
}
