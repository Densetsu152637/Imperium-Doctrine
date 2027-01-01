// Only the workflow on Doctrine main runs this driver. Treat release data and copied files as data.
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isMain } from '../scripts/hooks/lib/hook-io.mjs';

const OWNER = 'Densetsu152637';
const REPO = OWNER + '/Imperium-Doctrine';
const PINS = {
  tools: { repo: OWNER + '/Imperium-Tools', path: 'scripts/imperium-tools.lock.json' },
  ratio: { repo: OWNER + '/Ratio', path: '.github/ratio-pin.json' },
};
const SHA = /^[0-9a-f]{40}$/;
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const run = (program, ...args) => execFileSync(program, args, {
  encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'], timeout: 180_000,
}).trim();
const api = (path) => path.includes('/compare/')
  ? JSON.parse(run('gh', 'api', 'repos/' + path + '?per_page=1', '--jq', '{status}'))
  : JSON.parse(run('gh', 'api', 'repos/' + path));

function checkedPin({ version, commit }) {
  if (typeof version !== 'string' || !SEMVER.test(version) || typeof commit !== 'string' || !SHA.test(commit)) {
    throw new Error('Expected a stable version and a full commit SHA');
  }
  return { version, commit };
}

function newer(version, current) {
  const previous = current.split('.');
  for (const [index, part] of version.split('.').entries()) {
    if (part !== previous[index]) return BigInt(part) > BigInt(previous[index]);
  }
  return false;
}

/** Resolve only newer published stable tags. Both the old and new commits must remain on one main history. */
export function nextRelease(repo, current, get) {
  const pin = checkedPin(current);
  const release = get(repo + '/releases/latest');
  if (release.draft !== false || release.prerelease !== false || !release.tag_name?.startsWith('v')) {
    throw new Error('Expected a published stable vX.Y.Z release');
  }
  const version = release.tag_name.slice(1);
  if (!SEMVER.test(version)) throw new Error('Invalid release version');
  if (!newer(version, pin.version)) return null;
  const commit = get(repo + '/commits/refs/tags/v' + version).sha;
  const candidate = checkedPin({ version, commit });
  const forward = get(repo + '/compare/' + pin.commit + '...' + commit).status;
  const onMain = get(repo + '/compare/' + commit + '...main').status;
  if (forward !== 'ahead' || !['ahead', 'identical'].includes(onMain)) {
    throw new Error('Release must advance the current pin on upstream main');
  }
  return candidate;
}

const prefix = (name) => 'ci/update-' + name + '-v';

/** Keep a single outstanding proposal for each dependency, including drafts. */
export function hasProposal(name, pulls) {
  return pulls.some((pr) => pr.head.repo?.full_name === REPO && pr.head.ref.startsWith(prefix(name)));
}

function plan(name, pin) {
  if (name === 'tools') run(process.execPath, 'scripts/tools-sync.mjs', '--verify');
  const heads = run('gh', 'api', '--paginate', 'repos/' + REPO + '/pulls?state=open&per_page=100', '--jq', '.[] | {head:{ref:.head.ref,repo:{full_name:.head.repo.full_name}}} | @json');
  const pulls = heads ? heads.split('\n').map((line) => JSON.parse(line)) : [];
  if (hasProposal(name, pulls)) return console.log('A proposal is already open for ' + name);
  const release = nextRelease(pin.repo, readJson(pin.path), api);
  if (!release) return console.log('No newer stable release for ' + name);
  const head = OWNER + ':' + prefix(name) + release.version;
  const prior = api(REPO + '/pulls?state=closed&base=main&per_page=1&head=' + encodeURIComponent(head));
  if (prior.length) return console.log('Already proposed and closed: ' + head);
  appendFileSync(process.env.GITHUB_OUTPUT, 'version=' + release.version + '\ncommit=' + release.commit + '\n');
}

/** Update the one versioned scope sentence, rejecting stale or ambiguous documentation. */
export function updatePinGuide(guide, current, next) {
  const prefix = 'The current `' + current + '` pin covers';
  const lines = guide.split('\n');
  const matches = lines.filter((line) => line.startsWith('The current `'));
  if (matches.length !== 1 || !matches[0].startsWith(prefix)) throw new Error('Tools pin guide does not match the lock');
  return lines.map((line) => line.startsWith(prefix) ? line.replace(prefix, 'The current `' + next + '` pin covers') : line).join('\n');
}

/** Return a deterministic changelog entry for a validated stable dependency release. */
export function releaseFragment(name, version) {
  if (!Object.hasOwn(PINS, name) || typeof version !== 'string' || !SEMVER.test(version)) {
    throw new Error('Invalid dependency release');
  }
  const path = 'changelog.d/update-' + name + '-' + version.replaceAll('.', '-') + '.md';
  const change = name === 'tools' ? 'Updated the bundled Imperium-Tools scripts to ' : 'Updated the Ratio checks to use ';
  return { path, text: '---\nsection: Changed\n---\n- ' + change + version + '.\n' };
}

/** Require the pin and release entry. Allow Tools copies and deletions only at the two locks' paths. */
export function checkStaged(paths, pin, fragment, allowed) {
  const expected = new Set([pin, fragment, ...allowed]);
  if (!paths.includes(pin) || !paths.includes(fragment) || paths.some((path) => !expected.has(path))) {
    throw new Error('Unexpected dependency update paths');
  }
}

function prepare(name, pin, release) {
  if (process.env.GH_TOKEN || process.env.GITHUB_TOKEN) throw new Error('Prepare must run without API credentials');
  const current = readJson(pin.path);
  if (!newer(release.version, checkedPin(current).version)) throw new Error('Refusing to downgrade');
  let allowed = [];
  if (name === 'tools') {
    run(process.execPath, 'scripts/tools-sync.mjs', '--version', release.version);
    run(process.execPath, 'scripts/tools-sync.mjs', '--verify');
    const lock = readJson(pin.path);
    if (lock.commit !== release.commit || lock.version !== release.version) throw new Error('Tools release changed');
    const guide = 'scripts/tools-sync/README.md';
    writeFileSync(guide, updatePinGuide(readFileSync(guide, 'utf8'), current.version, lock.version));
    allowed = [guide, ...Object.keys(current.files), ...Object.keys(lock.files)];
    run('git', 'add', '-A', '--', 'scripts');
    const staged = new Set(run('git', 'ls-files', '-z', '--', 'scripts').split('\0'));
    if (Object.keys(lock.files).some((path) => !staged.has(path))) throw new Error('Missing staged Tools file');
  } else {
    writeFileSync(pin.path, JSON.stringify(release, null, 2) + '\n');
    run('git', 'add', '--', pin.path);
  }
  const fragment = releaseFragment(name, release.version);
  mkdirSync('changelog.d', { recursive: true });
  writeFileSync(fragment.path, fragment.text, { flag: 'wx' });
  run('git', 'add', '--', fragment.path);
  const paths = run('git', 'diff', '--cached', '--name-only', '--no-renames', '-z').split('\0').filter(Boolean);
  checkStaged(paths, pin.path, fragment.path, allowed);
  run('git', '-c', 'user.name=github-actions[bot]', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com',
    'commit', '-m', 'chore(deps): update ' + name + ' to v' + release.version);
}

function publish(name, pin, release) {
  if (!process.env.GH_TOKEN) throw new Error('Missing PR publication credentials');
  const base = run('git', 'rev-parse', 'HEAD^');
  if (api(REPO + '/commits/main').sha !== base) throw new Error('Doctrine main moved. Retry on the new head.');
  const branch = prefix(name) + release.version;
  const existing = api(REPO + '/git/matching-refs/heads/' + branch).find((ref) => ref.ref === 'refs/heads/' + branch);
  if (existing) {
    // A previous push may have succeeded before PR creation failed. Never replace an unfamiliar branch.
    const head = api(REPO + '/git/commits/' + existing.object.sha);
    if (head.tree.sha !== run('git', 'rev-parse', 'HEAD^{tree}') || head.parents.length !== 1 || head.parents[0].sha !== base) {
      throw new Error('Existing proposal branch differs from the verified candidate');
    }
  } else {
    run('git', '-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential',
      'push', 'origin', 'HEAD:refs/heads/' + branch);
  }
  const title = 'chore(deps): update ' + name + ' to v' + release.version;
  const body = 'Update from https://github.com/' + pin.repo + '/releases/tag/v' + release.version +
    ' at commit ' + release.commit + '. Review the pin and required CI before merging.';
  console.log(run('gh', 'pr', 'create', '--repo', REPO, '--base', 'main', '--head', branch, '--title', title, '--body', body));
}

if (isMain(import.meta.url)) {
  const { DEPENDENCY: name, VERSION: version, COMMIT: commit } = process.env;
  if (!Object.hasOwn(PINS, name)) throw new Error('Unknown dependency');
  const command = process.argv[2];
  if (command === 'plan') plan(name, PINS[name]);
  else if (command === 'prepare') prepare(name, PINS[name], checkedPin({ version, commit }));
  else if (command === 'publish') publish(name, PINS[name], checkedPin({ version, commit }));
  else throw new Error('Expected plan, prepare or publish');
}
