import { relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const sourceFile = /^tests\/orchestrations\/[A-Za-z0-9][A-Za-z0-9.-]{0,79}\.m?js(?![\s\S])/;
const workflowIds = [
  'capture-rule', 'debug-failure', 'digest-links', 'fix-round', 'implement-node', 'innovate',
  'inspect-media', 'land-chain', 'memory-prune', 'migrate', 'plan-check', 'pr-backlog-sweep',
  'release-gates', 'research', 'review-changes', 'review-fix', 'roadmap-sync', 'salvage-leaf',
  'security-assess',
  'shepherd-local', 'swarm-review', 'swarm-roadmap', 'triage-ci', 'upgrade-deps', 'validate-queue',
  'walk-journeys',
];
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

    // Test names may contain fixture data. Emit only an ID from the fixed list.
    const workflowId = typeof name === 'string' && workflowIds.find((id) => name.startsWith(`${id}: `));
    emitted++;
    yield `::error file=${path},line=${line},title=${workflowId || fallbackTitle}::Orchestration test failed.\n`;
  }
}
