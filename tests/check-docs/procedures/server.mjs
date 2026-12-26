import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

function section(markdown, heading) {
  const lines = markdown.split(/\r?\n/);
  const start = lines.indexOf(heading);
  assert.ok(start >= 0, `Missing heading ${heading}`);
  const level = heading.indexOf(' ');
  const remaining = lines.slice(start + 1);
  const end = remaining.findIndex((line) => /^#{1,6} /.test(line) && line.indexOf(' ') <= level);
  return (end < 0 ? remaining : remaining.slice(0, end)).join('\n');
}

test('a server contract implementation and review reach the shared design guide', () => {
  assert.match(read('workflows/AGENTS.root.md'), /Shared owners: every entry in the \[leaf index\]\(AGENTS\.leaf\.md#leaf-index\)/);
  assert.match(read('workflows/AGENTS.leaf.md'), /Changing or reviewing code[^\n]*doctrine:coding/);
  assert.match(read('agents/critic.md'), /Load the review's domain owners from the \[leaf index\]/);
  assert.match(read('skills/coding/SKILL.md'), /\[design and readability guide\]\(design\.md\)[^\n]*reviewing code/);
  const scope = section(read('skills/coding/design.md'), '## Server application boundaries').split('\n### ')[0];
  assert.match(scope, /changed request, startup, persistence or worker boundary/);
  assert.match(scope, /service-free helper edit/);
  assert.match(scope, /same revision/);
  assert.match(scope, /missing.+unverified/);
});

const cases = [
  ['HTTP contracts and connectors', /old consumer.+saved payload/, /expired cursor.+stable error/, /remove registration.+fixture fails at discovery/],
  ['ASP.NET Core', /ValidateOnStart/, /invalid required option.+host fails/, /scoped dependency.+singleton/],
  ['FastAPI', /TestClient.+context manager/, /malformed JSON.+422.+handler count stays zero/, /second acquisition fails.+first.+closed exactly once/],
  ['Django and Celery', /select_related.+prefetch_related/, /per-row query growth/, /rollback queues zero.+redelivery leaves one effect/],
  ['Ktor', /testApplication/, /invalid JSON.+400.+service spy stays empty/, /sibling route.+scope/],
  ['Laravel', /FormRequest.+validated\(\)/, /422.+database row is unchanged/, /independent checks can run in parallel/],
  ['NestJS', /TestingModule.+production bootstrap/, /guard.+401.+invalid DTO.+pipe emits 400/, /known conflict.+409.+unexpected exception.+500/],
  ['Spring Boot and Quarkus', /MockMvc.+\@QuarkusTest/, /transaction.+fresh read.+absent/i, /consumer.+typed error.+conflict/],
  ['Rails', /turbo-stream.+frame/, /invalid form.+422.+record count is unchanged/, /YJIT.+cold boot.+peak memory.+throughput/],
  ['tinystruct', /direct dispatcher.+HTTP adapter/, /same action.+same injected dependency/, /missing registration.+no service call/],
  ['Protocol digest interoperability', /project-pinned protocol vector/, /matching encoded bytes/, /substitution with SHA3-256.+mismatch/i],
];

for (const [heading, entry, expected, control] of cases) {
  test(`${heading} records a project-native entry, an expected outcome and an observable failure control`, () => {
    const procedure = section(read('skills/coding/design.md'), `### ${heading}`);
    assert.match(procedure, entry);
    assert.match(procedure, expected);
    assert.match(procedure, control);
  });
}
