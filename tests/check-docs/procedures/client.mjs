// These checks exercise reachable procedure text and inert examples. Running a framework,
// rendering a real page and judging a real deployment require separate project evidence.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { collectAnchors } from '../../../scripts/check-docs.mjs';

const read = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const guidePath = 'skills/coding/web-implementation.md';

function section(text, title) {
  const heading = `## ${title}\n`;
  const start = text.replaceAll('\r\n', '\n').split(heading)[1];
  assert.ok(start, `Missing section: ${title}`);
  return start.split(/^## /m)[0];
}

function example(sectionText, format) {
  const start = sectionText.indexOf(`\`\`\`${format}\n`);
  assert.notEqual(start, -1, `Missing ${format} example`);
  return sectionText.slice(start + format.length + 4).split('\n```')[0];
}

test('client: root UI acceptance and leaf implementation or review reach the web guide', () => {
  assert.match(read('workflows/AGENTS.root.md'), /UI work \(dispatch, acceptance\)[^|]+\| `doctrine:user-journeys`/);
  assert.match(read('skills/user-journeys/SKILL.md'), /\]\(\.\.\/coding\/ui-design\.md\)/);
  assert.match(read('agents/implementer.md'), /skills\/coding\/SKILL\.md#apply-these-rules/);
  assert.match(read('agents/critic.md'), /workflows\/AGENTS\.leaf\.md#leaf-index/);
  assert.match(read('workflows/AGENTS.leaf.md'), /Changing or reviewing code[^|]+\| `doctrine:coding`/);
  assert.match(read('skills/coding/SKILL.md'), /\]\(ui-design\.md\) when designing, building or reviewing/);
  const route = section(read('skills/coding/ui-design.md'), 'Web implementation');
  assert.match(route, /\]\(web-implementation\.md#select-the-applicable-checks\)/);
  const guide = read(guidePath);
  const anchors = collectAnchors(guide);
  assert.ok(anchors.has('select-the-applicable-checks'));
  const entry = section(guide, 'Select the applicable checks');
  assert.match(entry, /implementation and review/);
  assert.match(entry, /private route skips public indexability/);
});

test('client: plain React ref review reaches the React check and skips Next.js', () => {
  const guide = read(guidePath);
  const entry = section(guide, 'Select the applicable checks');
  assert.match(entry, /plain React SPA[^\n]+\]\(#react-refs\)[^\n]+skips the Next\.js checks/);
  const refs = section(guide, 'React refs');
  assert.match(refs, /mutable ref reads and writes out of ordinary render/);
  assert.match(refs, /useImperativeHandle.*props cannot express/);
  assert.doesNotMatch(section(guide, 'Next.js server and client boundaries'), /useImperativeHandle/);
});

test('client: Next.js 16 Pages Router development reaches A08 without loading RSC checks', () => {
  const guide = read(guidePath);
  const entry = section(guide, 'Select the applicable checks');
  assert.match(entry, /Next\.js 16 Pages Router[^\n]+\]\(#nextjs-development-bundler\)[^\n]+skips the Server Component checks/);
  const bundler = section(guide, 'Next.js development bundler');
  assert.match(bundler, /Next\.js 16 and later.*Turbopack.*webpack/);
  assert.match(bundler, /App Router and Pages Router/);
  assert.doesNotMatch(section(guide, 'Next.js server and client boundaries'), /Turbopack/);
});

test('client: framework branches identify a valid case and a different diagnostic for each stack', () => {
  const guide = read(guidePath);
  const next = section(guide, 'Next.js server and client boundaries');
  assert.match(next, /Client Component imports a server-only module/);
  assert.match(next, /server-rendered.*children/);
  assert.match(next, /independent requests.*sequential/);
  const vue = section(guide, 'Vue and Nuxt');
  assert.match(vue, /reactive filter.*second route/);
  assert.match(vue, /vue-tsc --noEmit.*Nuxt.*typecheck/);
  assert.match(vue, /useAsyncData.*useFetch/);
  assert.match(vue, /second request.*first request/);
  const angular = section(guide, 'Angular');
  assert.match(angular, /@angular\/core.*@angular\/cli/);
  assert.match(angular, /takeUntilDestroyed/);
  assert.match(angular, /navigate away.*stale emission/);
  assert.match(angular, /invalid form.*valid submission/);
});

test('client: SSR evidence detects initial content drift and a request-lifetime error', () => {
  const ssr = section(read(guidePath), 'Server render and hydration evidence');
  const cases = JSON.parse(example(ssr, 'json'));
  const baseline = cases[0];
  assert.equal(baseline.serverHeading, baseline.firstClientHeading);
  assert.equal(baseline.initialFetches, 1);
  assert.notEqual(cases[1].serverHeading, cases[1].firstClientHeading);
  assert.equal(cases[1].initialFetches, 2);
  assert.notEqual(cases[2].route, baseline.route);
  assert.equal(cases[2].serverHeading, baseline.serverHeading);
  assert.match(ssr, /hydration warnings/);
  assert.match(ssr, /separate request contexts/);
});

test('client: a shareable catalogue URL survives reload and exposes a dropped filter', () => {
  const state = section(read(guidePath), 'Shareable URL state');
  const [firstPath, secondPath, droppedFilter] = example(state, 'text').split('\n');
  const first = new URL(firstPath, 'https://catalogue.example');
  const second = new URL(secondPath, first);
  assert.equal(first.searchParams.get('topic'), 'maps');
  assert.equal(second.searchParams.get('topic'), 'maps');
  assert.equal(second.searchParams.get('sort'), 'title');
  assert.equal(new URL(second.href).searchParams.get('page'), '2');
  assert.equal(new URL(droppedFilter, first).searchParams.has('topic'), false);
  assert.match(state, /Back and Forward/);
  assert.match(state, /supported filter, sort and page controls match/);
});

test('client: the public page example surfaces an indexing block despite a canonical link', () => {
  const audit = section(read(guidePath), 'Public indexability');
  const { route, sitemap, eligible, blocked } = JSON.parse(example(audit, 'json'));
  const response = new Response('', eligible);
  const blockedResponse = new Response('', blocked);
  assert.equal(response.status, 200);
  assert.ok(sitemap.includes(route));
  const eligibleLink = response.headers.get('link');
  assert.equal(eligibleLink, `<${route}>; rel="canonical"`);
  assert.equal(blockedResponse.headers.get('link'), eligibleLink);
  assert.equal(response.headers.has('x-robots-tag'), false);
  assert.equal(blockedResponse.headers.get('x-robots-tag'), 'noindex');
  assert.match(audit, /visible page facts/);
  assert.match(audit, /robots\.txt.*meta robots.*X-Robots-Tag/s);
});

test('client: visual reference, token drift and interruption make distinct evidence demands', () => {
  const uiDesign = read('skills/coding/ui-design.md');
  const motion = section(uiDesign, 'Motion');
  const consistency = section(uiDesign, 'Consistency and layout stability');
  const review = section(uiDesign, 'Review with real screenshots');
  assert.match(motion, /reopen during exit.*focus/);
  assert.match(motion, /removed route.*pending animation/);
  assert.match(consistency, /literal or competing token.*file and line/);
  assert.match(review, /group.*by page, viewport and state/);
  assert.match(review, /mixed source revisions.*recapture/);
  assert.match(review, /independent review.*canonical diff.*current rendered evidence/);
});

test('client: Vite config-only implementation and review route to artifact checks', () => {
  const design = read('skills/coding/ui-design.md');
  assert.match(design, /Load when:[^\n]+browser build configuration/);
  const route = section(design, 'Web implementation');
  assert.match(route, /browser build configuration[^\n]+\]\(web-implementation\.md#select-the-applicable-checks\)/);
  const guide = read(guidePath);
  assert.match(guide, /Load when: implementing or reviewing[^\n]+browser build configuration/);
  const entry = section(guide, 'Select the applicable checks');
  assert.match(entry, /Vite frontend[^\n]+`envPrefix` or `define`[^\n]+\]\(#vite-public-configuration\)[^\n]+even when the component code is unchanged/);
  assert.match(entry, /Unrelated backend configuration[^\n]+stays with its configuration owner/);
  const config = section(read(guidePath), 'Vite public configuration');
  assert.match(config, /\]\(\.\.\/environment-configuration\/SKILL\.md#secret-handling\)/);
  assert.match(config, /development route and the production artifact/);
  assert.match(config, /private-mode sentinel.*emitted output.*config or replacement/);
});
