import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import { check, collectAnchors, parseFrontmatter } from '../../../scripts/check-docs.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const writingPath = 'skills/coding/writing.md';
const readRepo = (path) => readFileSync(join(root, path), 'utf8').replace(/\r\n/g, '\n');
const writing = readRepo(writingPath);

const setupFixture = (t) => {
  const path = mkdtempSync(join(tmpdir(), 'doctrine-content-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
};

const git = (cwd, args) => {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout?.trim() ?? '', stderr: result.stderr?.trim() ?? '' };
};

const mustGit = (cwd, args) => {
  const result = git(cwd, args);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
};

const specFixture = (t) => {
  const path = setupFixture(t);
  mustGit(path, ['init', '--quiet', '--template=']);
  mkdirSync(join(path, 'src'));
  writeFileSync(join(path, 'src', 'handler.txt'), 'status: ready\n');
  writeFileSync(join(path, 'src', 'retired.txt'), 'status: retired\n');
  mustGit(path, ['add', '--', 'src']);
  mustGit(path, [
    '-c', 'user.name=Docs fixture', '-c', 'user.email=fixture@example.invalid',
    '-c', 'commit.gpgSign=false', 'commit', '--quiet', '-m', 'Verified revision',
  ]);
  return { path, revision: mustGit(path, ['rev-parse', 'HEAD']) };
};

const documentedCommands = writing.split('\n').filter((line) => /^git (rev-parse|--literal-pathspecs|hash-object|ls-tree|ls-files|diff) /.test(line));

const checkFreshness = (path, revision, inputs) => {
  assert.equal(documentedCommands.length, 5);
  return documentedCommands.map((line) => {
    const args = line.split(' ').slice(1).flatMap((arg) => {
      if (arg === '<inputs>') return inputs;
      return [arg.replace('<verified-revision>', revision)];
    });
    return git(path, args);
  });
};

test('root and leaf enter writing for a standalone documentation audit', () => {
  const entry = readRepo('AGENTS.md');
  assert.match(entry, /\(workflows\/AGENTS\.root\.md\)/);
  assert.match(entry, /\(workflows\/AGENTS\.leaf\.md\)/);
  assert.match(readRepo('workflows/AGENTS.root.md'), /Shared owners:.*\(AGENTS\.leaf\.md#leaf-index\)/);
  const leafIndex = readRepo('workflows/AGENTS.leaf.md');
  assert.match(leafIndex, /\| Docs, specs, reports.*(?:\[writing\]\(\.\.\/skills\/coding\/writing\.md\)|doctrine:coding.*\(writing; onboarding\))/);
  assert.match(readRepo('skills/coding/SKILL.md'), /\[writing\]\(writing\.md\)/);
  assert.match(writing, /Load when: writing or reviewing .+standalone read-only documentation audits/);
  assert.ok(collectAnchors(writing).has('documentation-audit-and-placement'));
  assert.ok(collectAnchors(writing).has('module-maps-and-tours'));
});

test('the documented Git procedure confirms the tracked inputs at the pinned revision', (t) => {
  const { path, revision } = specFixture(t);
  const inputs = ['src/handler.txt', 'src/retired.txt'];
  const results = checkFreshness(path, revision, inputs);
  assert.deepEqual(results.map((result) => result.status), [0, 0, 0, 0, 0]);
  assert.equal(results[0].stdout, revision);
  assert.deepEqual(results[1].stdout.split(/\r?\n/), inputs);
  assert.deepEqual(results[2].stdout.split(/\r?\n/), inputs);
  assert.equal(results[4].stdout, '');
});

test('the same procedure exposes changed, deleted, new and untracked spec inputs', (t) => {
  const { path, revision } = specFixture(t);
  writeFileSync(join(path, 'src', 'handler.txt'), 'status: complete\n');
  writeFileSync(join(path, 'src', 'added.txt'), 'status: pending\n');
  writeFileSync(join(path, 'src', 'local.txt'), 'status: local\n');
  mustGit(path, ['rm', '--quiet', '--', 'src/retired.txt']);
  mustGit(path, ['add', '--', 'src/added.txt']);
  const inputs = ['src/added.txt', 'src/handler.txt', 'src/local.txt', 'src/retired.txt'];
  const results = checkFreshness(path, revision, inputs);
  assert.deepEqual(results.map((result) => result.status === 0), [true, true, false, false, true]);
  assert.deepEqual(results[1].stdout.split(/\r?\n/), ['src/handler.txt', 'src/retired.txt']);
  assert.match(results[2].stderr, /src\/local\.txt/);
  assert.deepEqual(results[4].stdout.split(/\r?\n/), [
    'A\tsrc/added.txt', 'M\tsrc/handler.txt', 'D\tsrc/retired.txt',
  ]);
  assert.notEqual(checkFreshness(path, 'missing-revision', inputs)[0].status, 0);
});

test('a sparse checkout leaves a declared input tracked but unavailable', (t) => {
  const { path, revision } = specFixture(t);
  const input = 'src/retired.txt';
  mustGit(path, ['sparse-checkout', 'set', '--no-cone', '/src/handler.txt']);
  assert.equal(mustGit(path, ['ls-files', '-t', '--', input]), 'S src/retired.txt');
  assert.equal(existsSync(join(path, input)), false);

  const [resolved, previous, tracked, readable, diff] = checkFreshness(path, revision, [input]);
  assert.equal(resolved.stdout, revision);
  assert.equal(previous.stdout, input);
  assert.equal(tracked.stdout, input);
  assert.notEqual(readable.status, 0);
  assert.match(readable.stderr, /src\/retired\.txt/);
  assert.equal(diff.status, 0);
  assert.equal(diff.stdout, '');
  assert.match(writing, /If the read fails, check each file individually to locate every unavailable input\. Report those paths and leave freshness unverified\./);
});

test('the documented tour and provenance links resolve with the existing checker', async () => {
  assert.match(writing, /\[setup section\]\(\.\.\/\.\.\/README\.md#setup\)/);
  assert.match(readRepo('scripts/check-docs.mjs'), /^export async function check\(/m);
  const findings = await check({ root, paths: [writingPath] });
  assert.deepEqual(findings, []);
});

test('the same checker reports a missing decision anchor without updating the reviewed document', async (t) => {
  const root = setupFixture(t);
  const doc = join(root, 'README.md');
  writeFileSync(join(root, 'decisions.md'), '# Decisions\n\n## Access rules\n');
  const valid = '# Handbook\n\nRead [the decision](decisions.md#access-rules).\n';
  const stale = valid.replace('#access-rules', '#old-rules');
  writeFileSync(doc, valid);
  assert.deepEqual(await check({ root, paths: ['README.md'] }), []);
  writeFileSync(doc, stale);
  const findings = await check({ root, paths: ['README.md'] });
  assert.deepEqual(findings.map(({ level, file, msg }) => ({ level, file, msg })), [
    { level: 'error', file: 'README.md', msg: 'anchor not found: decisions.md#old-rules' },
  ]);
  assert.equal(readFileSync(doc, 'utf8'), stale);
});

test('a read-only reference audit reports drift against the canonical CLI and keeps the candidate', (t) => {
  assert.match(writing, /When a standalone audit finds stale output, report the precise difference and the owning section\. Regenerate only when the task authorizes updates\./);
  const fixture = setupFixture(t);
  const reference = join(fixture, 'reference.md');
  const guideSection = '## Scope options';
  const result = spawnSync(process.execPath, ['scripts/check-docs.mjs', '--help'], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const canonicalOptions = new Set(result.stdout.match(/--[\w-]+/g));
  const unsupportedOptions = () => {
    const text = readFileSync(reference, 'utf8');
    const candidates = text.match(/--[\w-]+/g) ?? [];
    assert.ok(text.includes(guideSection));
    return candidates.filter((option) => !canonicalOptions.has(option));
  };

  const currentReference = guideSection + '\n\nUse --paths to scope the docs check.\n';
  writeFileSync(reference, currentReference);
  assert.deepEqual(unsupportedOptions(), []);
  assert.equal(readFileSync(reference, 'utf8'), currentReference);

  const staleReference = currentReference.replace('--paths', '--path');
  writeFileSync(reference, staleReference);
  assert.deepEqual(unsupportedOptions(), ['--path']);
  assert.equal(readFileSync(reference, 'utf8'), staleReference, 'report the drift at reference.md#scope-options');
  assert.equal(existsSync(join(fixture, 'generated-reference.md')), false);
});

test('a read-only role audit reports a required missing path and honors an intentional omission', async (t) => {
  assert.match(writing, /Report a required missing path or dead anchor as a mechanical finding/);
  assert.match(writing, /Honor intentional omissions\./);
  assert.match(writing, /When asked for an audit, leave edits and new artifacts to a separately authorized implementation scope\./);
  const root = setupFixture(t);
  const decisionPath = join(root, 'decisions.md');
  const roleMapPath = join(root, 'README.md');
  const roleMap = [
    '# Documentation roles',
    '',
    '- Decision index: required at [decisions.md](decisions.md).',
    '- Release history: intentionally omitted. The sample has no published releases.',
    '',
  ].join('\n');
  writeFileSync(roleMapPath, roleMap);

  // The existing checker observes the file link. The role status is part of the reviewed map.
  const findings = await check({ root, paths: ['README.md'] });
  assert.deepEqual(findings.map(({ level, file, line, msg }) => ({ level, file, line, msg })), [
    { level: 'error', file: 'README.md', line: 3, msg: 'link target not found: decisions.md' },
  ]);
  assert.equal(readFileSync(roleMapPath, 'utf8'), roleMap);
  assert.equal(existsSync(decisionPath), false);
  assert.equal(existsSync(join(root, 'releases.md')), false);

  const decisions = '# Decisions\n';
  writeFileSync(decisionPath, decisions);
  assert.deepEqual(await check({ root, paths: ['README.md'] }), []);
  assert.equal(readFileSync(decisionPath, 'utf8'), decisions);
});

test('the content fragment uses the Docs section', () => {
  const fragment = parseFrontmatter(readRepo('changelog.d/ecc-content.md'));
  assert.equal(fragment?.section, 'Docs');
});

const writingSection = (heading) => {
  const start = writing.indexOf('## ' + heading + '\n');
  assert.notEqual(start, -1, 'shared writing owner must supply ' + heading);
  return writing.slice(start).split(/\n(?=## )/, 1)[0];
};

const mapInputs = (path, revision) => {
  const rows = mustGit(path, ['show', revision + ':routes.tsv']).split(/\r?\n/);
  return new Map(rows.map((row) => row.split('\t')));
};

test('module-map receipt verifies independent candidates against two checked revisions', (t) => {
  assert.match(writingSection('Module maps and tours'), /hand off.+baseline and current revisions.+added, moved and removed entries/i);
  const { path } = specFixture(t);
  const input = join(path, 'routes.tsv');
  writeFileSync(input, 'settings\tsrc/handler.txt\nlegacy\tsrc/retired.txt\n');
  mustGit(path, ['add', '--', 'routes.tsv']);
  const commit = ['-c', 'user.name=Docs fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgSign=false', 'commit', '--quiet', '-m'];
  mustGit(path, [...commit, 'Baseline route registry']);
  const baseline = mustGit(path, ['rev-parse', 'HEAD']);
  mkdirSync(join(path, 'adapter'));
  writeFileSync(join(path, 'adapter', 'settings.txt'), 'settings: export\n');
  writeFileSync(input, 'settings\tadapter/settings.txt\nstatus\tsrc/handler.txt\n');
  mustGit(path, ['rm', '--quiet', '--', 'src/retired.txt']);
  mustGit(path, ['add', '--', 'routes.tsv', 'adapter/settings.txt']);
  mustGit(path, [...commit, 'Move settings and replace legacy route']);
  const current = mustGit(path, ['rev-parse', 'HEAD']);
  const before = mapInputs(path, baseline);
  const after = mapInputs(path, current);
  const candidate = {
    baseline,
    current,
    currentMap: [['settings', 'adapter/settings.txt'], ['status', 'src/handler.txt']],
    added: [['status', 'src/handler.txt']],
    moved: [['settings', 'src/handler.txt', 'adapter/settings.txt']],
    removed: [['legacy', 'src/retired.txt']],
  };
  const expected = {
    baseline,
    current,
    currentMap: [...after],
    added: [...after].filter(([route]) => !before.has(route)),
    moved: [...after].filter(([route, locator]) => before.has(route) && before.get(route) !== locator)
      .map(([route, locator]) => [route, before.get(route), locator]),
    removed: [...before].filter(([route]) => !after.has(route)),
  };
  const verify = (receipt) => assert.deepEqual(receipt, expected);
  verify(candidate);
  before.forEach((locator) => assert.equal(git(path, ['cat-file', '-e', baseline + ':' + locator]).status, 0));
  after.forEach((locator) => assert.equal(git(path, ['cat-file', '-e', current + ':' + locator]).status, 0));
  assert.notEqual(git(path, ['cat-file', '-e', current + ':src/retired.txt']).status, 0);
  const staleMap = [...candidate.currentMap, ['legacy', 'src/retired.txt']];
  assert.throws(() => verify({ ...candidate, currentMap: staleMap }), { code: 'ERR_ASSERTION' });
  assert.throws(() => verify({ ...candidate, moved: [['settings', 'adapter/settings.txt']] }), { code: 'ERR_ASSERTION' });
  const revisionless = Object.fromEntries(Object.entries(candidate).filter(([key]) => key !== 'baseline'));
  assert.throws(() => verify(revisionless), { code: 'ERR_ASSERTION' });
});

const htmlFixture = (retention, listener) => [
  '<!doctype html>',
  '<meta charset="utf-8">',
  '<h1>Settings export</h1>',
  '<img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" alt="Settings preview">',
  '<p>Export starts automatically after saving.</p>',
  '<p>History: ' + retention + ' days.</p>',
  '<button id="save">Save</button><button id="export">Export</button><output id="result"></output>',
  '<script>',
  'const output = document.querySelector("#result");',
  'const exportSettings = () => { output.textContent = "settings exported"; };',
  listener,
  '</script>',
].join('\n');

const originalHtml = htmlFixture(30, 'document.querySelector("#save").addEventListener("click", exportSettings);');
const correctedHtml = htmlFixture(60, 'document.querySelector("#save").addEventListener("click", exportSettings);');
const manualHtml = htmlFixture(60, 'document.querySelector("#export").addEventListener("click", exportSettings);');

test('a scoped HTML correction preserves the heading, image, prose and original bytes outside the fact', (t) => {
  const guide = writingSection('Scoped artifact revisions');
  assert.match(guide, /original bytes.+unverified/);
  assert.match(guide, /headings, images and substantive narrative/);
  const root = setupFixture(t);
  const originalFile = join(root, 'original.html');
  writeFileSync(originalFile, originalHtml);
  assert.equal(correctedHtml.replace('History: 60 days.', 'History: 30 days.'), readFileSync(originalFile, 'utf8'));
  assert.match(manualHtml, /Export starts automatically after saving/);
  assert.throws(() => readFileSync(join(root, 'missing-original.html'), 'utf8'), { code: 'ENOENT' });
});

const observedExport = (html) => {
  const save = new EventTarget();
  const exportButton = new EventTarget();
  const output = { textContent: '' };
  const elements = { '#save': save, '#export': exportButton, '#result': output };
  const script = html.match(/<script>([\s\S]+?)<\/script>/)[1];
  runInNewContext(script, { document: { querySelector: (selector) => elements[selector] } }, { timeout: 1000 });
  save.dispatchEvent(new Event('click'));
  const afterSave = output.textContent;
  exportButton.dispatchEvent(new Event('click'));
  return { afterSave, afterExport: output.textContent };
};

test('the actual inline script exports on Save and exposes the manual-only HTML candidate', () => {
  const expected = { afterSave: 'settings exported', afterExport: 'settings exported' };
  assert.deepEqual(observedExport(originalHtml), expected);
  assert.deepEqual(observedExport(correctedHtml), expected);
  assert.deepEqual(observedExport(manualHtml), { afterSave: '', afterExport: 'settings exported' });
});

// Opt in to an already installed Chromium executable for real browser readback.
const browserExecutable = process.env.DOCTRINE_CONTENT_BROWSER;
test('installed Chromium observes the saved export in the exact HTML fixture candidates', { skip: !browserExecutable }, (t) => {
  const root = setupFixture(t);
  const driver = [
    '<script>',
    'document.querySelector("#save").click();',
    'document.body.dataset.afterSave = document.querySelector("#result").textContent;',
    'document.querySelector("#export").click();',
    'document.body.dataset.afterExport = document.querySelector("#result").textContent;',
    '</script>',
  ].join('\n');
  const observe = (name, html) => {
    const file = join(root, name + '.html');
    writeFileSync(file, html + '\n' + driver);
    const result = spawnSync(browserExecutable, [
      '--headless=new', '--disable-gpu', '--disable-background-networking', '--disable-extensions',
      '--disable-sync', '--disable-component-update', '--disable-domain-reliability', '--no-first-run',
      '--host-resolver-rules=MAP * ~NOTFOUND', '--user-data-dir=' + join(root, name), '--dump-dom', pathToFileURL(file).href,
    ], { encoding: 'utf8', timeout: 15000, windowsHide: true });
    assert.equal(result.status, 0, result.error?.message ?? result.stderr);
    const body = result.stdout.match(/<body\b[^>]*>/)?.[0] ?? '';
    return [body.match(/data-after-save="([^"]*)"/)?.[1], body.match(/data-after-export="([^"]*)"/)?.[1]];
  };
  assert.deepEqual(observe('original', originalHtml), ['settings exported', 'settings exported']);
  assert.deepEqual(observe('corrected', correctedHtml), ['settings exported', 'settings exported']);
  assert.deepEqual(observe('manual', manualHtml), ['', 'settings exported']);
});

const technicalArticle = `# Keep the settings snapshot predictable

## Start with the value you received

You are reviewing a settings export for a small desktop application. The preferences screen shows a switch for automatic exports, a name for the current profile, and a preview of the settings file. Start with the switch because it gives you a case that is easy to observe. Turn it off, export the settings, and read the file. You want the file to preserve the user's choice, even when the same application would enable exports for a new profile. Keep the example small enough to compare the input, the visible switch, and the exported value in one place.

## Choose a default for an absent value

Use the default when the saved value is absent. In this example, \`saved.autoExport ?? true\` uses true when the saved value is undefined or null and keeps an explicit false [F1]. The saved value and the default can be discussed separately. Write down which case you are verifying before running the export. If you have a profile with the switch disabled, put it first in your notes. Then add a profile that omits the setting. Give each profile a short name so someone else can repeat both checks with the same starting values.

Use a small JavaScript example to make the boundary visible. Set \`saved\` to an object with \`autoExport: false\` and \`profile: 'Desk'\`. Construct a snapshot with \`{ ...saved, autoExport: saved.autoExport ?? true }\`. In that expression the spread carries the profile field into the result [F2]. The following property supplies the value for the automatic export switch. Inspect the resulting object before writing the file. You should see the profile name beside the explicit false. In a second run, omit the switch from the input and look for true in the same place.

\`\`\`js
JSON.stringify({ ...saved, autoExport: saved.autoExport ?? true }, null, 2)
\`\`\`

For the first run, use the profile whose switch is off. Keep that output beside the profile with no saved switch.

## Read the returned file

Export the snapshot with \`JSON.stringify(snapshot, null, 2)\`. The third argument gives the file two spaces of indentation [F3]. Read the text your example returns, including the braces and line breaks, and use the visible profile name to locate the right output. You can compare just these fields while keeping the complete file for the reviewer. Ask the reviewer to repeat the same checks with the displayed toggle state and a separate case for the missing field. Record which input they used beside each observed output.

Keep the first returned file with its input profile while you try the second case. You can put the two files side by side and highlight the switch in each. Read the name first, then read the switch, and use the order from your notes when you report the results. If the names are hard to distinguish, start again with clearly named profiles. That makes the inspection simpler for the next reader. Keep the original snapshot in view until you have checked the actual output from the run you plan to describe.

## Give the reviewer one reproducible check

Tell the reviewer exactly where to start and what to compare. For the first case, use a profile named Desk with the switch off. Run the example, open the returned text, and find the profile and switch fields. For the second case, begin with the same profile name and leave the switch field out of the example input. Use the same command and inspect the same two fields. Mark the operation complete after you have recorded both observations. Someone reviewing the change later can use the two short inputs and the notes to repeat your work.

If a screenshot or an export was prepared before the latest change, set it aside and repeat the example with the candidate you plan to discuss. Write down the revision or the file you used and the result you saw. Keep these details near the example so the reader can check the claim without reading all of your review notes. If you have only an old result, label it with that older revision and leave the candidate unchecked. This preserves a clear distinction between an observation and a check that still needs to run.

## Leave a clear result

Finish by naming the two cases you checked and giving the reviewer a way to open each result. Keep the file names close to the observations. A brief summary can say that the first example kept the switch off and the second example used the default. Point back to the exact inputs and the returned text if somebody needs to inspect the result. Remove speculation about larger profiles or export speed unless you have a source or a separate verified example for it. Give the reader the evidence that lets them make the next change with confidence. The reviewer should be able to locate the original profile, rerun the sample with either input, and match the written result to the export.`;

const articleSources = new Map([
  ['F1', 'Supplied fact F1: nullish defaults retain explicit false.'],
  ['F2', 'Supplied fact F2: copying props into the snapshot retains the separately supplied profile name.'],
  ['F3', 'Supplied fact F3: JSON text serialized with a spacing argument of two indents the fields by two spaces.'],
]);

const articleExample = (candidate, saved) => {
  // Only the static article fixtures defined in this module are executed.
  const snippet = candidate.match(/^```js\n([\s\S]+?)\n```$/m)?.[1];
  assert.ok(snippet, 'the returned article must contain its runnable example');
  return runInNewContext(snippet, { saved }, { timeout: 1000 });
};

test('the long-form article runs its published example and traces the three source facts', () => {
  const guide = writingSection('Long-form articles');
  assert.match(guide, /style samples\. Agree on observable voice features/);
  assert.match(guide, /unsupported claim/);
  const samples = [
    'Start with your saved profile. Check the setting in the file before you share it.',
    'Open your candidate and find the profile name. Record what you saw beside the input.',
  ];
  assert.ok(samples.every((sample) => /\byou(?:r)?\b/.test(sample)));
  assert.match(technicalArticle, /^## Start with/m);
  assert.match(technicalArticle, /\bYou\b/);
  const words = technicalArticle.match(/[\p{L}\p{N}]+(?:[’'-][\p{L}\p{N}]+)*/gu).length;
  assert.ok(words >= 780 && words <= 850, 'finished draft is about 800 words');

  const disabled = { autoExport: false, profile: 'Desk' };
  const output = articleExample(technicalArticle, disabled);
  assert.equal(output, '{\n  "autoExport": false,\n  "profile": "Desk"\n}');
  assert.equal(JSON.parse(articleExample(technicalArticle, { profile: 'Desk' })).autoExport, true);
  assert.match(technicalArticle, /keeps an explicit false \[F1\]/);
  assert.match(technicalArticle, /spread carries the profile field into the result \[F2\]/);
  assert.match(technicalArticle, /two spaces of indentation \[F3\]/);

  const wrongCode = technicalArticle.replace('autoExport: saved.autoExport ?? true }, null, 2)', 'autoExport: saved.autoExport || true }, null, 2)');
  assert.throws(() => assert.equal(articleExample(wrongCode, disabled), output), { code: 'ERR_ASSERTION' });
  assert.equal(JSON.parse(articleExample(wrongCode, disabled)).autoExport, true);

  const claimSources = (candidate) => [...candidate.matchAll(/\[(F\d+)\]/g)].map((match) => match[1]);
  assert.deepEqual(claimSources(technicalArticle), [...articleSources.keys()]);
  const unsupported = technicalArticle + '\nExports always finish in under 50 milliseconds [F4].';
  assert.deepEqual(claimSources(unsupported).filter((id) => !articleSources.has(id)), ['F4']);
});

test('a staged runbook draft yields the synthetic handoff without the removed lookup', () => {
  const guide = writingSection('Portable runbook drafts');
  assert.match(guide, /Keep a supplied private runbook and the staged candidate private\./);
  const source = { inputs: ['profile'], lookups: ['local profile store'], output: 'handoff' };
  const candidate = { inputs: ['profileName'], lookups: [], step: 'Handoff ready for {profileName}.', output: 'handoff' };
  const publicFixture = { profileName: 'Desk' };
  assert.equal(candidate.output, source.output);
  assert.equal(candidate.lookups.length, 0);
  const referencedFields = (draft) => [...draft.step.matchAll(/\{(\w+)\}/g)].map((match) => match[1]);
  assert.deepEqual(referencedFields(candidate), candidate.inputs);
  assert.match(guide, /Exercise the staged steps with synthetic values/);
  const executeFixture = (draft, values) => {
    const missing = referencedFields(draft).filter((field) => !Object.hasOwn(values, field));
    if (missing.length) return { missing };
    return { handoff: draft.step.replace(/\{(\w+)\}/g, (_, field) => values[field]) };
  };
  assert.deepEqual(executeFixture(candidate, publicFixture), { handoff: 'Handoff ready for Desk.' });
  assert.deepEqual(executeFixture(candidate, {}), { missing: ['profileName'] });
  const hiddenDependency = { ...candidate, step: candidate.step + ' Use {localProfileID}.' };
  assert.deepEqual(executeFixture(hiddenDependency, publicFixture), { missing: ['localProfileID'] });
});

test('prompt drafting keeps an unresolved owner explicit and direct requests in implementation', () => {
  const guide = writingSection('Prompt drafts');
  assert.match(guide, /Keep direct implementation requests on the implementation route/);
  assert.match(readRepo('workflows/AGENTS.leaf.md'), /Changing or reviewing code, new functions or modules.*doctrine:coding/);
  assert.match(guide, /settings export/i);
  assert.match(guide, /\[authoritative settings file\]/);
  assert.match(guide, /exported file.+saved value/);
});

test('document authoring handoff identifies inputs and a clean readback prerequisite', () => {
  const guide = writingSection('Presentation and PDF handoff');
  assert.match(guide, /authorized editable source/);
  assert.match(guide, /speaker notes, reading order, assets and overflow/);
  assert.match(guide, /same revision/);
  assert.match(guide, /lost notes or a stale or unreadable PDF/);
});
