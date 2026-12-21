import { relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const sourceFile = /^tests\/orchestrations\/[A-Za-z0-9][A-Za-z0-9.-]{0,79}\.m?js(?![\s\S])/;
const unsafeTitle = /[^A-Za-z0-9 ._,'":()?!-]/;
const fallbackTitle = 'Orchestration test failed';

function repositoryFile(file) {
  if (typeof file !== 'string') return null;
  try {
    const filename = file.startsWith('file:') ? fileURLToPath(file) : file;
    const path = relative(root, filename).split(sep).join('/');
    return sourceFile.test(path) ? path : null;
  } catch {
    return null;
  }
}

export default async function* annotations(events) {
  let emitted = 0;
  for await (const { type, data } of events) {
    if (emitted >= 10 || type !== 'test:fail' || !data || data.todo || data.skip) continue;
    const { file, line, name } = data;
    if (!Number.isSafeInteger(line) || line < 1) continue;
    const path = repositoryFile(file);
    if (!path) continue;

    // Only the test declaration's name can supply text for the annotation.
    const label = typeof name === 'string' && !unsafeTitle.test(name)
      ? name.replace(/[,:]/g, '').trim().slice(0, 96).trimEnd()
      : '';
    emitted++;
    yield `::error file=${path},line=${line},title=${label || fallbackTitle}::Orchestration test failed.\n`;
  }
}
