// Generator of tests/hooks/fixtures/git-rules-regression.json: a seeded, deterministic sample of deny-heavy command
// lines (git subcommands with abbreviated and obfuscated options, wrappers, nested shells, publish and infrastructure
// tools, heredocs, noise) with the decision the CURRENT git guard gives for each ("level:rule" or null) in a fixed
// context. Regenerate only for an intended rule change:
//   node tests/hooks/fixtures/gen-git-rules-regression.mjs
// and review the diff of the decisions. The test never runs this generator; it replays the committed fixture. The
// file's `probes` section (hand-written bypass probes, REVIEW-2) is not generated; the generator keeps it unchanged.
import fs from 'node:fs';
import { evaluateGitCommand } from '../../../scripts/hooks/lib/git-rules.mjs';

let seed = 20241215;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const many = (f, max) => { const k = Math.floor(rnd() * (max + 1)); const r = []; for (let i = 0; i < k; i++) r.push(f()); return r; };

const GLOBALS = ['-C', 'dir', '-C ../x', '-c core.hooksPath=/dev/null', '-c core.hookspath=x', '-c CORE.HOOKSPATH=x', '-c user.name=x', '--config-env=core.hooksPath=X', '--config-env core.hooksPath=X', '--git-dir=.git', '--git-dir .git', '--work-tree=.', '--work-tree .', '--namespace ns', '--no-pager', '-p', '--bare', '--super-prefix p'];
const SUBS = {
  push: ['--force', '--forc', '--fo', '-f', '-uf', '--force-with-lease', '--force-w', '--force-if-includes', '--no-force', '+main', 'origin', 'origin', 'main', '--mirror', '--mir', '--no-verify', '--no-v', '--no-ver', '--verify', '--delete', '--del', '-d', ':branch', ':', 'tag', 'v1.2.3', '1.0', 'refs/tags/x', 'HEAD:refs/tags/y', '+refs/tags/z', '--tags', '--follow-tags', '--dry-run', '-n', '--', '-o', 'opt', '--push-option', 'x', '--repo', 'r', 'HEAD', 'mytag', '--exec', 'e', '-v', '--set-upstream', '-u'],
  commit: ['-n', '-an', '-am', 'msg', '-m', '-n', '--no-verify', '--no-veri', '--amend', '--am', '--ame', '-C', 'HEAD', '-uno', '-Sx', '--fixup', 'x', '-F', 'f', '-t', 'n', '--', '-n', '--verify', '--message=-n', '--allow-empty'],
  merge: ['--no-verify', '--no-ver', '-m', '--no-verify', '-s', 'ours', '--squash', 'main', '--', '-X', 'x', '-S', '--verify'],
  pull: ['--no-verify', '--no-ve', '-n', '--rebase', '-s', 'x', 'origin', 'main', '--', '--no-stat', '-o', '--no-verify'],
  am: ['--no-verify', '--no-v', '-3', 'patch', '--directory', 'd', '-p', '1', '--'],
  rebase: ['--continue', '--abort', '--skip', '--quit', '--edit-todo', '--cont', '-i', '--interactive', 'main', 'origin/main', '@{u}', '--onto', 'x', '--autostash', '-q', '-v', '--no-verify', '--exec', 'cmd', '-x', 'c', '--root', '--', 'a', 'b', '-'],
  reset: ['--hard', '--soft', '--mixed', '--merge', '--keep', '--ha', 'HEAD', '@', 'HEAD~1', 'HEAD^', '@{1}', 'origin/main', 'main', '--', 'file', '-q', '--pathspec-from-file', 'f'],
  'filter-branch': ['--force', '--tree-filter', 'x', 'HEAD'],
  'filter-repo': ['--analyze', '--path', 'x', '--force'],
  status: ['-s', '--force'], log: ['--oneline'], tag: ['-d', 'v1'], branch: ['-D', 'x'], checkout: ['-f', 'x'], clean: ['-fdx'], stash: ['drop'],
};
const gitCmd = () => {
  const sub = pick(Object.keys(SUBS));
  return ['git', ...many(() => pick(GLOBALS), 2), sub, ...many(() => pick(SUBS[sub]), 5)].join(' ');
};
const TOOLS = [
  () => `npm ${pick(['publish', 'publish --dry-run', '-w x publish', 'publish --dry-run=false', 'run build', '--prefix p publish', '-- publish', 'PUBLISH'])}`,
  () => `pnpm publish${pick(['', ' --dry-run', ' --dry-run=0'])}`,
  () => `yarn ${pick(['npm publish', 'publish', 'npm -w x publish', 'add x'])}`,
  () => `cargo ${pick(['publish', 'publish -n', 'publish --dry-run', '-Z x publish', '--config c publish', 'build', '+nightly publish', '-p x publish'])}`,
  () => `twine ${pick(['upload dist/*', 'check', '--verbose upload x'])}`,
  () => `${pick(['python', 'python3', 'python3.12', 'py', 'pythonw'])} ${pick(['-m twine upload x', '-m pip install', '-c x', '-m'])}`,
  () => `gh ${pick(['release create v1', 'release edit v1 --draft=false', 'release edit v1 --draft false', 'release edit v1 --draft=0', 'release edit v1 --draft', '-R o/r release create', 'pr create', 'release list'])}`,
  () => `${pick(['terraform', 'tofu'])} ${pick(['apply', 'destroy', 'plan', '-chdir=x apply', 'apply -auto-approve'])}`,
  () => `pulumi ${pick(['up', 'update', 'destroy', 'preview', '-C x up', '-s dev up'])}`,
  () => `kubectl ${pick(['apply -f x', 'delete pod x', 'get pods', 'apply --dry-run=client -f x', '-n ns apply', 'create ns x', 'patch x', 'replace -f x', 'apply --dry-run=none'])}`,
  () => `helm ${pick(['install x y', 'upgrade x y', 'uninstall x', 'rollback x', 'list', 'install --dry-run x', '-n ns delete x'])}`,
];
const WRAP = ['', '', 'env ', 'env X=1 ', 'env -u X ', 'X=1 ', 'A=1 B=2 ', 'sudo ', 'sudo -u root ', 'doas ', 'nohup ', 'exec ', 'command ', 'builtin ', 'time ', 'nice -n 5 ', 'timeout 5 ', 'timeout -k 1 5 ', 'xargs ', 'xargs -n 1 ', 'stdbuf -o L ', 'wsl ', 'wsl -- ', 'wsl -d Ubuntu ', 'ionice -c 3 ', 'setsid ', '! ', '{ ', 'if ', 'then ', 'while ', 'noglob ', 'call ', '/usr/bin/', 'C:\\Git\\bin\\', '"', "'", 'GIT=1 '];
const exe = (s) => s.replace(/^git\b/, pick(['git', 'git', 'Git', 'GIT.EXE', 'git.exe', '/usr/bin/git', 'C:/Program Files/Git/cmd/git.exe', 'git.cmd', '"git"']));
const simple = () => (rnd() < 0.65 ? exe(gitCmd()) : pick(TOOLS)());
const quoteSQ = (s) => `'${s.replace(/'/g, "'\\''")}'`;
const quoteDQ = (s) => `"${s.replace(/(["\\$`])/g, '\\$1')}"`;
const b64 = (s) => Buffer.from(s, 'utf16le').toString('base64');
const nest = (depth) => {
  const s = depth > 0 && rnd() < 0.5 ? compound(depth - 1) : simple();
  switch (Math.floor(rnd() * 16)) {
    case 0: return `bash -c ${quoteSQ(s)}`;
    case 1: return `sh -lc ${quoteDQ(s)}`;
    case 2: return `zsh -xc ${quoteSQ(s)}`;
    case 3: return `powershell -Command ${quoteDQ(s)}`;
    case 4: return `pwsh -NoProfile -c ${quoteSQ(s)}`;
    case 5: return `pwsh -EncodedCommand ${b64(s)}`;
    case 6: return `powershell -ep bypass -e ${b64(s)}`;
    case 7: return `cmd /c ${s}`;
    case 8: return `cmd.exe /C "${s}"`;
    case 9: return `eval ${quoteSQ(s)}`;
    case 10: return `iex ${quoteDQ(s)}`;
    case 11: return `$(${s})`;
    case 12: return `\`${s}\``;
    case 13: return `(${s})`;
    case 14: return `echo "$(${s})"`;
    default: return `${pick(WRAP)}${s}`;
  }
};
const SEPS = [' ; ', ' && ', ' || ', ' | ', ' & ', '\n', ';', '&&', '|&', ' |& ', '\r\n'];
const NOISE = ['echo hi', '# comment git push --force', 'cat <<EOF\ngit push --force\nEOF', 'cat <<-"E"\n\tgit push -f\n\tE', "cat <<< 'git push -f'", '2>&1', '>/dev/null', '&>log', 'echo `date`', "echo $'a\\'b'", 'echo ${X}', 'echo \\; git push -f', 'echo "a\\"b"', "@'\ngit push -f\n'@", '@"\n$(git push -f)\n"@', 'echo `"git push -f`"', "echo 'it''s'", 'cd x', 'git status', 'echo \\\ngit push -f'];
const decorate = (s) => {
  let r = s;
  if (rnd() < 0.15) r = r.replace(/ /g, () => pick([' ', '  ', '\t', ' \\\n']));
  if (rnd() < 0.1) r = r.replace(/-/g, () => pick(['-', '\\-', '"-"', "'-'", '`-']));
  if (rnd() < 0.1) r = r.replace(/push|force|verify|amend|hooksPath/g, (m) => pick([m, `"${m}"`, `'${m}'`, `${m[0]}"${m.slice(1)}"`, `${m[0]}\\${m.slice(1)}`, `${m[0]}\`${m.slice(1)}`, m.toUpperCase()]));
  if (rnd() < 0.08) r = r + pick([' 2>&1', ' > out', ' >> out', ' < in', ' &> x', ' 2> e', ' >|x']);
  return r;
};
const compound = (depth) => {
  const parts = [];
  const k = 1 + Math.floor(rnd() * 3);
  for (let i = 0; i < k; i++) parts.push(rnd() < 0.2 ? pick(NOISE) : rnd() < 0.4 ? nest(depth) : simple());
  return parts.map(decorate).reduce((a, b) => a + pick(SEPS) + b);
};

const CTXS = [];
for (const isLeaf of [false, true]) for (const pushed of [false, true]) for (const ff of [false, true]) for (const tag of [false, true]) for (const intake of [undefined, 'INTAKE']) CTXS.push({ isLeaf, pushed, ff, tag, intake });
const mkCtx = (c, shell, log) => ({
  shell, isLeaf: c.isLeaf, cwd: '/w', intakeMessage: c.intake,
  headIsPushed: (g, cwd) => { log.push(['p', JSON.stringify(g), cwd]); return c.pushed; },
  headIsAncestorOf: (g, cwd, t) => { log.push(['a', JSON.stringify(g), cwd, t]); return c.ff; },
  refIsTag: (g, cwd, nm) => { log.push(['t', JSON.stringify(g), cwd, nm]); return c.tag; },
});


const CASES = 1000;
const cases = [];
for (let t = 0; t < CASES; t++) {
  const cmd = compound(2);
  const shell = t % 2 ? 'powershell' : 'bash';
  const ci = (t * 7 + 3) % CTXS.length;
  const r = evaluateGitCommand(cmd, mkCtx(CTXS[ci], shell, []));
  cases.push([cmd, shell, ci, r ? r.level + ':' + r.rule : null]);
}
const out = new URL('./git-rules-regression.json', import.meta.url);
// The hand-written bypass probes (`probes`: [command, expected, context flags, shell]) are kept as they are, one per line.
const probes = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')).probes : undefined;
const NL = String.fromCharCode(10);
const probeText = probes
  ? `,${NL}"probes":{"about":${JSON.stringify(probes.about)},"cases":[${NL}${probes.cases.map((c) => JSON.stringify(c)).join(`,${NL}`)}${NL}]}`
  : '';
fs.writeFileSync(out, JSON.stringify({ ctxs: CTXS, cases }).slice(0, -1) + probeText + '}' + NL);
console.log('wrote ' + cases.length + ' cases');
