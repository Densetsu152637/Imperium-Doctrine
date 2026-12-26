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

const leafWorkflow = 'workflows/AGENTS.leaf.md';
const rootWorkflow = 'workflows/AGENTS.root.md';
const codingSkill = 'skills/coding/SKILL.md';
const designGuide = 'skills/coding/design.md';

function designTrigger(coding) {
  const rule = section(coding, '## Apply these rules').split('\n')
    .find((line) => line.includes('[design and readability guide](design.md)'));
  assert.ok(rule, 'Coding standards must link the design guide');
  assert.match(rule, /when creating files or modules, adding substantial code, or reviewing code/);
}

function assertCriticRoute(critic, leaf, coding) {
  assert.match(critic, /(?:^|[.!?][ \t]+)Load (?:the review's )?domain owners from the \[leaf index\]\(\$\{CLAUDE_PLUGIN_ROOT\}\/workflows\/AGENTS\.leaf\.md#leaf-index\)/m);
  assert.match(section(leaf, '## Leaf index'), /^\| Changing or reviewing code, new functions or modules \| `doctrine:coding` \(Apply these rules\)/m);
  designTrigger(coding);
}


function productionSessionCheck(fastApi) {
  assert.match(fastApi, /override.+for contract isolation/);
  assert.match(fastApi, /keep the production session dependency.+inject an observable factory beneath it/);
  assert.match(fastApi, /mapped error.+one close.+fresh read.+no partial write/);
  assert.match(fastApi, /actual lifespan.+registration of each cleanup before the next acquisition/);
}

test('the root and assigned implementer reach the coding guide for a small transaction-boundary implementation', () => {
  assert.match(read(rootWorkflow), /Shared owners: every entry in the \[leaf index\]\(AGENTS\.leaf\.md#leaf-index\)/);
  assert.match(read(leafWorkflow), /\| Changing or reviewing code, new functions or modules \| `doctrine:coding` \(Apply these rules\)/);
  assert.match(read('agents/implementer.md'), /Apply \[coding standards\]\(\$\{CLAUDE_PLUGIN_ROOT\}\/skills\/coding\/SKILL\.md\)/);
  designTrigger(read(codingSkill));
  const trace = section(read(designGuide), '## Server application boundaries').split('\n### ')[0];
  assert.match(trace, /In an existing handler.+commit placement.+transaction ownership.+substantial logic/);
  assert.match(trace, /fresh read.+unchanged after failure/);
});

test('the critic reaches the changed request boundary and leaves a reviewed service-free helper outside the procedure', () => {
  assertCriticRoute(read('agents/critic.md'), read(leafWorkflow), read(codingSkill));
  const trace = section(read(designGuide), '## Server application boundaries').split('\n### ')[0];
  assert.match(trace, /reviewing.+request, startup, persistence or worker boundary/);
  assert.match(trace, /service-free helper edit.+pure display-label change.+language guide/);
  assert.match(trace, /same revision/);
  assert.match(trace, /missing.+unverified/);
});

test('the critic route rejects a diverted directive, a retargeted link or a missing coding owner', () => {
  const critic = read('agents/critic.md');
  const leaf = read(leafWorkflow);
  const coding = read(codingSkill);
  const retargeted = critic.replace('/workflows/AGENTS.leaf.md#leaf-index', '/workflows/AGENTS.leaf.md#execution-authority');
  assert.notEqual(retargeted, critic);
  assert.throws(() => assertCriticRoute(retargeted, leaf, coding), assert.AssertionError);

  const withoutCoding = leaf.replace(/^\| Changing or reviewing code, new functions or modules \|[^\r\n]+/m, '');
  assert.notEqual(withoutCoding, leaf);
  assert.throws(() => assertCriticRoute(critic, withoutCoding, coding), assert.AssertionError);

  const diverted = critic.replace(/Load (?:the review's )?domain owners from the /, 'Load domain owners from the root workflow instead of the ');
  assert.notEqual(diverted, critic);
  assert.throws(() => assertCriticRoute(diverted, leaf, coding), assert.AssertionError);
});


test('a route trace rejects removal of the implementer entry condition', () => {
  const weakened = read(codingSkill).replace('creating files or modules, adding substantial code, or reviewing code', 'reviewing code');
  assert.notEqual(weakened, read(codingSkill));
  assert.throws(() => designTrigger(weakened), assert.AssertionError);
});

test('FastAPI contract isolation and cleanup use distinct test seams', () => {
  const fastApi = section(read(designGuide), '### FastAPI');
  productionSessionCheck(fastApi);
  const weakened = fastApi.replace('registration of each cleanup before the next acquisition', 'cleanup');
  assert.notEqual(weakened, fastApi);
  assert.throws(() => productionSessionCheck(weakened), assert.AssertionError);
});

test('Spring service rollback and Rails invalid update checks observe persisted state', () => {
  const guide = read(designGuide);
  const jvm = section(guide, '### Spring Boot and Quarkus');
  assert.match(jvm, /Spring service owns the transaction.+after the first write.+fresh read.+neither write/);
  const rails = section(guide, '### Rails');
  assert.match(rails, /invalid create.+422.+record count is unchanged/);
  assert.match(rails, /invalid update.+422.+reload the row.+all changed attributes.+unchanged/);
  assert.match(rails, /changing an attribute.+count stays fixed.+must fail/);
});


function quarkusRollbackCheck(quarkus) {
  assert.match(quarkus, /unique key absent before the request/);
  assert.match(quarkus, /flush the first insert.+database read.+same transaction.+exact inserted row by key.+inject failure/);
  assert.match(quarkus, /typed conflict response.+fresh read.+same key is absent/);
}

test('Panache rollback checks an executed write and correlates both database observations', () => {
  const jvm = section(read(designGuide), '### Spring Boot and Quarkus');
  const quarkus = jvm.split('\n\n').find((paragraph) => paragraph.includes('@QuarkusTest'));
  assert.ok(quarkus);
  quarkusRollbackCheck(quarkus);

  const stagedOnly = quarkus.replace('flush the first insert and confirm with a database read in the same transaction that the exact inserted row by key exists', 'stage the first insert');
  assert.notEqual(stagedOnly, quarkus);
  assert.throws(() => quarkusRollbackCheck(stagedOnly), assert.AssertionError);

  const differentRow = quarkus.replace('the same key is absent', 'a different key is absent');
  assert.notEqual(differentRow, quarkus);
  assert.throws(() => quarkusRollbackCheck(differentRow), assert.AssertionError);
});

test('other transaction rollback examples preserve a keyed pre-failure observation', () => {
  const guide = read(designGuide);
  assert.match(section(guide, '### Spring Boot and Quarkus'), /exact item key.+before injecting failure.+fresh read/);
  assert.match(section(guide, '### FastAPI'), /same written key.+before the error.+fresh read/);
  assert.match(section(guide, '### Django and Celery'), /observe callback registration.+before rolling back/);
});

const cases = [
  ['HTTP contracts and connectors', /old consumer.+saved payload/, /expired cursor.+stable error/, /remove registration.+fixture fails at discovery/],
  ['ASP.NET Core', /ValidateOnStart/, /invalid required option.+host fails/, /scoped dependency.+singleton/],
  ['FastAPI', /TestClient.+context manager/, /malformed JSON.+422.+handler count stays zero/, /second acquisition fails.+first.+closed exactly once/],
  ['Django and Celery', /select_related.+prefetch_related/, /per-row query growth/, /rollback queues zero.+redelivery leaves one effect/],
  ['Ktor', /testApplication/, /invalid JSON.+400.+service spy stays empty/i, /sibling route.+scope/],
  ['Laravel', /FormRequest.+validated\(\)/, /422.+database row is unchanged/, /independent checks can run in parallel/],
  ['NestJS', /TestingModule.+production bootstrap/, /guard.+401.+invalid DTO.+pipe emits 400/, /known conflict.+409.+unexpected exception.+500/],
  ['Spring Boot and Quarkus', /MockMvc[\s\S]+@QuarkusTest/, /transaction.+fresh read.+absent/i, /typed conflict response.+fresh read.+same key is absent/],
  ['Rails', /turbo-stream.+frame/, /invalid create.+422.+record count is unchanged/, /YJIT.+cold boot.+peak memory.+throughput/],
  ['tinystruct', /direct dispatcher.+HTTP adapter/, /same action.+same injected dependency/, /missing registration.+no service call/],
  ['Protocol digest interoperability', /project-pinned protocol vector/, /matching encoded bytes/, /substitution with SHA3-256.+mismatch/i],
];

for (const [heading, entry, expected, control] of cases) {
  test(`${heading} documents its application fixture and failure control`, () => {
    const procedure = section(read('skills/coding/design.md'), `### ${heading}`);
    assert.match(procedure, entry);
    assert.match(procedure, expected);
    assert.match(procedure, control);
  });
}
