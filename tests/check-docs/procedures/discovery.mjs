import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { collectAnchors, LINK_RE, linkRel, section } from '../../../scripts/check-docs/markdown.mjs';
import { frontmatter } from '../../../scripts/hooks/lib/skills-index.mjs';
import { renderPackage } from '../../../scripts/hosts/lib/pack.mjs';
import { loadRegistry } from '../../../scripts/hosts/lib/registry.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const guide = 'evals/discovery.md';
const read = (path) => readFileSync(join(root, path), 'utf8').replaceAll('\r\n', '\n');
const links = (path, text) => [...text.matchAll(LINK_RE)].map((match) => linkRel(root, path, match[1]));
const cases = readdirSync(join(root, 'evals'))
  .filter((name) => name.endsWith('-skill') && !name.startsWith('no-')).toSorted();
const pairs = section(read(guide), 'Pairs').lines.flatMap((line) => {
  const match = /^\| `([a-z-]+)-skill` \| (.+?) \| `([a-z-]+)` \|$/.exec(line);
  return match ? [{ skill: match[1], nearby: match[2], route: match[3] }] : [];
});
const hasSkill = (name) => existsSync(join(root, 'skills', name, 'SKILL.md'));

function pairProblems(rows, caseNames) {
  const found = [];
  for (const name of caseNames) {
    const count = rows.filter((row) => `${row.skill}-skill` === name).length;
    if (count !== 1) found.push(`${name}: ${count} rows`);
  }
  for (const { skill, nearby, route } of rows) {
    if (!caseNames.includes(`${skill}-skill`)) found.push(`${skill}: no trigger case`);
    if (route === skill) found.push(`${skill}: nearby request keeps the same route`);
    if (route !== 'none' && !hasSkill(route)) found.push(`${skill}: unknown route ${route}`);
    if (rows.filter((row) => row.nearby === nearby).length > 1) found.push(`${skill}: repeated nearby request`);
  }
  return found;
}

// A host lists a skill from its stub when it has another skill root, else from the source skill.
function deliveryProblems(host, contents, skill) {
  const body = `skills/${skill}/SKILL.md`;
  if (!contents.has(body)) return [`${host.id}: ${skill} body missing`];
  const source = frontmatter(read(body));
  return host.skills.roots.flatMap((skillRoot) => {
    const file = `${skillRoot}/${skill}/SKILL.md`;
    if (!contents.has(file)) return [`${host.id}: ${file} not listed`];
    const listed = frontmatter(contents.get(file).toString('utf8'));
    return ['name', 'description'].filter((key) => !listed?.[key] || listed[key] !== source[key])
      .map((key) => `${host.id}: ${file} ${key} differs`);
  });
}

test('every trigger case is paired with a nearby request that takes another route', () => {
  assert.ok(cases.length > 0);
  assert.deepEqual(pairProblems(pairs, cases), []);
});

test('the pair check rejects missing, same-route, unknown-route and repeated pairs', () => {
  const [first, second, ...rest] = pairs;
  const bad = (rows) => pairProblems(rows, cases).join('\n');
  assert.match(bad([second, ...rest]), /0 rows/);
  assert.match(bad([{ ...first, route: first.skill }, second, ...rest]), /same route/);
  assert.match(bad([{ ...first, route: 'no-such-guide' }, second, ...rest]), /unknown route/);
  assert.match(bad([first, { ...second, nearby: first.nearby }, ...rest]), /repeated nearby/);
});

test('each host package lists and ships both routes of every pair', () => {
  const { hosts, errors } = loadRegistry(root);
  assert.deepEqual(errors, []);
  assert.ok(hosts.length > 0);
  for (const host of hosts) {
    const { contents } = renderPackage(host, { root });
    const routes = pairs.flatMap(({ skill, route }) => route === 'none' ? [skill] : [skill, route]);
    assert.deepEqual([...new Set(routes)].flatMap((skill) => deliveryProblems(host, contents, skill)), []);

    const [skillRoot] = host.skills.roots;
    const file = `${skillRoot}/debugging/SKILL.md`;
    const absent = new Map(contents);
    absent.delete(file);
    assert.notDeepEqual(deliveryProblems(host, absent, 'debugging'), [], `${host.id}: absent listing`);
    const changed = contents.get(file).toString('utf8').replace(/^description: .*$/m, 'description: "Other."');
    assert.notDeepEqual(deliveryProblems(host, new Map([...contents, [file, Buffer.from(changed)]]), 'debugging'),
      [], `${host.id}: changed description`);
  }
});

test('the Imperium manifest entry and every paired skill body are in the checkout', () => {
  const manifest = read('imperium-workflow.toml');
  assert.match(manifest, /^skills_prefix = "doctrine"$/m);
  const entry = /^imperium = "([^"]+)"$/m.exec(manifest)?.[1];
  assert.ok(entry && existsSync(join(root, entry)), 'imperium entry');
  const routes = pairs.flatMap(({ skill, route }) => route === 'none' ? [skill] : [skill, route]);
  assert.deepEqual(routes.filter((skill) => !hasSkill(skill)), []);
});

test('eval work reaches the discovery pairs and an installed missing skill goes to host diagnosis', () => {
  const policy = section(read('evals/README.md'), 'Coverage policy').lines.join('\n');
  assert.ok(links('evals/README.md', policy).includes(guide));
  const procedure = section(read(guide), 'Procedure').lines.join('\n');
  assert.ok(links(guide, procedure).includes('hosts/README.md'));
  assert.ok(collectAnchors(read('hosts/README.md')).has('diagnosing-a-host-mismatch'));
  const diagnosis = section(read('hosts/README.md'), 'Diagnosing a host mismatch').lines.join('\n');
  assert.ok(!links('hosts/README.md', diagnosis).includes(guide));
});
