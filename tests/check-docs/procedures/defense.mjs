import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const root = read('../../../workflows/AGENTS.root.md');
const leaf = read('../../../workflows/AGENTS.leaf.md');
const guide = read('../../../skills/security-assessment/SKILL.md');
const scope = guide.split('\n## Scope and threat model\n')[1]?.split('\n## ')[0] ?? '';
const defense = guide.split('\n## Defensive application review\n')[1]?.split('\n## ')[0] ?? '';
const route = /\[defensive application review\]\(#defensive-application-review\)/;

test('the selected security-assessment owner directs root and assigned reviewers to the defensive checks', () => {
  assert.match(root, /Shared owners: every entry in the \[leaf index\]\(AGENTS\.leaf\.md#leaf-index\)/);
  assert.match(leaf, /^\|[^|]+\| `doctrine:security-assessment`, from Scope and threat model/m);
  assert.match(scope, /authorized targets\/environment, revision, and expected controls/);
  assert.match(scope, /\[auditor profile\]\(\.\.\/\.\.\/profiles\/AGENTS\.auditor\.md\)/);
  assert.match(scope, route);
  assert.ok(scope.search(route) < scope.indexOf('For other focused threat reviews'));
  assert.match(scope, /Apply these checks even when a runner is available/);
  assert.match(defense, /supplied evidence[\s\S]+authorized synthetic fixtures/);
});

function section(heading) {
  return defense.split(`\n### ${heading}\n`)[1]?.split('\n### ')[0] ?? '';
}

const checks = [
  ['Dependencies and source', 'dependency intake distinguishes an approved local check from registry disclosure', [
    /authorized[\s\S]+nonmutating[\s\S]+before review/,
    /manifest and lockfile[\s\S]+lifecycle scripts[\s\S]+integrity/,
    /passing install[\s\S]+substituted integrity[\s\S]+remains a finding/,
    /registry query[\s\S]+only when[\s\S]+disclosure[\s\S]+authorized/,
    /missing or stale advisory evidence[^\n]+unverified/i,
  ]],
  ['Dependencies and source', 'a legitimate Unicode use requires a located and reviewed exception', [
    /file, line and code point/,
    /documented right-to-left label[^\n]+rendering and purpose/,
    /unexplained direction control[\s\S]+open/,
  ]],
  ['Review records and private intake', 'exceptions stay exact, current and acknowledged', [
    /root-approved[\s\S]+exact finding selector[\s\S]+reviewer[\s\S]+expiry or re-review trigger/,
    /expired[\s\S]+different path[\s\S]+open/,
  ]],
  ['Review records and private intake', 'posture uses scoped receipts and vulnerability intake stays private', [
    /opted-in repositories[\s\S]+revision[\s\S]+coverage[\s\S]+unverified/,
    /summaries[\s\S]+source contents/,
    /old revision[\s\S]+unverified/,
    /supported versions[^\n]+verify the listed official distribution[^\n]+private intake/,
    /acknowledgment[\s\S]+triage[\s\S]+fix[\s\S]+coordinated disclosure/,
    /public ticket[\s\S]+private channel/,
  ]],
  ['Mandatory configuration readiness', 'Go and Rust readiness paired with a missing required setting', [
    /Go[\s\S]+Rust[\s\S]+startup[\s\S]+readiness/,
    /valid synthetic fixture[\s\S]+normal readiness/,
    /same fixture[\s\S]+required setting absent[\s\S]+dependent service[\s\S]+unavailable/,
    /diagnostic[\s\S]+names the setting[\s\S]+omits its value/,
    /process liveness alone[^\n]+unverified/i,
  ]],
  ['Distributed web and mobile artifacts', 'Vue readback requires evidence from the same server and complete public output', [
    /Vue[^\n]+Vite[^\n]+revision[^\n]+artifact digest/,
    /effective server configuration[^\n]+received the harmless server-only sentinel/,
    /complete public distribution inventory[^\n]+entry assets[^\n]+lazy chunks[^\n]+copied public files[^\n]+public source maps/,
    /reconcile the build manifest[^\n]+read every inventoried public file/i,
    /manifest alone[^\n]+unverified/i,
    /mounted files[^\n]+managed stores/,
  ]],
  ['Distributed web and mobile artifacts', 'a complete Vue evidence pair can pass and a public sentinel fails', [
    /server confirms the sentinel[^\n]+public marker is present[^\n]+help\.txt[^\n]+read every public file[^\n]+passes/,
    /server-only sentinel in a lazy chunk[^\n]+fails/,
  ]],
  ['Distributed web and mobile artifacts', 'Vue leaves missing server evidence and incomplete output unverified', [
    /public files are identical[^\n]+server observation is missing[^\n]+unverified/,
    /manifest omits the copied file[^\n]+distribution inventory includes it[^\n]+unverified until the file is read/,
    /missing or stale output[^\n]+unverified/i,
  ]],
  ['Distributed web and mobile artifacts', 'Expo and Kotlin evidence is tied to the release candidate', [
    /Expo[\s\S]+packaged bundle[\s\S]+platform secure storage[\s\S]+permission disclosures/,
    /Kotlin[\s\S]+release build[\s\S]+WebView/,
    /test token[^\n]+bundled[^\n]+fails/,
    /unexpected WebView capability[^\n]+release stays open/,
  ]],
  ['Browser and server boundaries', 'Angular and Nuxt distinguish client data from server-side controls', [
    /Angular[\s\S]+sanitizer-bypass[\s\S]+route guard[\s\S]+TransferState/,
    /public locale[\s\S]+private profile field[\s\S]+fails/,
    /Nitro[^\n]+validation[^\n]+serializ[^\n]+approved destination/,
    /unapproved destination[\s\S]+omit forwarded credentials/,
  ]],
  ['Browser and server boundaries', 'React actions and loopback admission check independent controls', [
    /React[^\n]+server-only module[^\n]+authentication[^\n]+record permission[^\n]+at execution/,
    /two synthetic accounts[\s\S]+denied/,
    /Host and Origin[\s\S]+separate admission inputs/,
    /expected Host[\s\S]+unexpected Origin[\s\S]+denied/,
  ]],
  ['Browser and server boundaries', 'edge review proves public assets and immutable scripts from deployment evidence', [
    /content security policy[\s\S]+third-party scripts[\s\S]+integrity/,
    /private source map[\s\S]+open finding/,
    /crawler directives supply no access-control evidence/i,
  ]],
  ['Framework and platform boundaries', 'mobile review checks actual grants, logout and entry parsing', [
    /HarmonyOS[\s\S]+manifest[\s\S]+runtime request[\s\S]+denied[\s\S]+fallback/,
    /Flutter[\s\S]+platform secure storage[\s\S]+logout[\s\S]+deep link/,
    /Apple[\s\S]+Keychain[\s\S]+ATS[\s\S]+pasteboard/,
    /revoked or denied[\s\S]+fallback[\s\S]+unrecognized link[\s\S]+no navigation/,
  ]],
  ['Framework and platform boundaries', 'PHP session, Laravel ownership and Rails recovery have separate negative controls', [
    /PHP[^\n]+built-in password APIs[^\n]+rotates the session identifier[^\n]+privilege change/,
    /previous session identifier[\s\S]+unusable/,
    /Laravel[\s\S]+policy[\s\S]+mass assignment[\s\S]+ownership or role/,
    /attempted ownership change[\s\S]+denied/,
    /Rails[^\n]+recovery[^\n]+expire[^\n]+rate limit/,
    /second use[\s\S]+rejected/,
  ]],
  ['Framework and platform boundaries', 'Django, Spring and Perl retain the actual enforcement boundary', [
    /Django[\s\S]+middleware order[\s\S]+production cookie[\s\S]+proxy/,
    /missing middleware[\s\S]+open finding/,
    /Spring[\s\S]+first matching filter chain[\s\S]+method permission/,
    /broader filter chain[\s\S]+fails/,
    /Perl[\s\S]+canonical path[\s\S]+approved base[\s\S]+child environment/,
    /outside the base[\s\S]+denied/,
  ]],
  ['Contract safeguards', 'Solidity checks distinguish intended, rejected and observed outcomes', [
    /minimum output[\s\S]+deadline[\s\S]+confirmed receipt[\s\S]+pause/,
    /ordinary in-bound fixture[\s\S]+succeeds/,
    /below-minimum[\s\S]+expired[\s\S]+paused[\s\S]+rejected/,
  ]],
];

for (const [heading, scenario, requirements] of checks) {
  test(scenario, () => {
    const procedure = section(heading);
    for (const requirement of requirements) {
      assert.ok(requirement.test(procedure), `${heading} must cover ${requirement}`);
    }
  });
}

test('the direct-upload procedure stays reachable for the same verified object', () => {
  assert.match(scope, /direct uploads[\s\S]+\[tool authority and evidence\]\(#tool-authority-and-evidence\)/);
  assert.match(guide, /Bind the attachment to that immutable verified object identity/);
  assert.match(guide, /Check current access again at serving[\s\S]+same verified identity/);
});
