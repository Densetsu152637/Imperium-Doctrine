// The tool calls a transcript (JSON lines) records, newest part of a long file only.
import fs from 'node:fs';

const MAX_BYTES = 16 * 1024 * 1024;

function tail(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const buf = Buffer.alloc(Math.min(size, MAX_BYTES));
    const n = fs.readSync(fd, buf, 0, buf.length, size - buf.length);
    return buf.subarray(0, n).toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

/** [{ name, input, cwd }] of the main chain's tool calls; [] when the file cannot be read. */
export function toolCalls(file, { sidechain = false } = {}) {
  let text;
  try {
    text = tail(file);
  } catch {
    return [];
  }
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.includes('tool_use')) continue;
    let rec;
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }
    if ((rec?.isSidechain && !sidechain) || !Array.isArray(rec?.message?.content)) continue;
    for (const part of rec.message.content) {
      if (part?.type === 'tool_use') out.push({ name: String(part.name), input: part.input ?? {}, cwd: rec.cwd });
    }
  }
  return out;
}
