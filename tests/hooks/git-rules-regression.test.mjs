// Regression guard for the git guard's analysis (scripts/hooks/lib/git-rules*). Two layers:
//  1. An isolated table: one command per case with exactly one expected finding ("level:rule" or null), each run in
//     the context that exposes it. Every deny and ask path, wrapper (env, NAME=, sudo -u, nice -n, timeout, wsl --,
//     bash/cmd/powershell/eval), parser form (backtick, $( ), &, line continuation, heredoc, comment, here-string)
//     and the fail-closed limits (nesting 5 levels, 16 unwrap steps, size: past them the command is denied as analysis-limit) have cases, so removing or weakening one path fails its case.
//  2. A seeded sample of 1,000 compound lines (fixtures/git-rules-regression.json, from
//     fixtures/gen-git-rules-regression.mjs) whose recorded top decision (level and rule) must not change. Compound
//     lines can mask a single weakened rule, so layer 2 guards the interactions and layer 1 the individual rules.
//  3. The same file's `probes` section: hand-written REVIEW-2 bypass probes, each with its expected decision.
// Not analysed (documented follow-up): Start-Process, parallel, ssh and docker exec (the command runs elsewhere or
// through a launcher the guard does not model).
// Guarantee: a change to a decision in these layers fails here. It does not cover messages (git-guard.test.mjs does)
// or inputs outside the table and the sample.
import '../sandbox-home.mjs';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateGitCommand } from '../../scripts/hooks/lib/git-rules.mjs';

/** Evaluation context: repository queries answer from flags instead of git. */
const contextFor = (c, shell = 'bash') => ({
  shell,
  isLeaf: !!c.leaf,
  cwd: '/w',
  intakeMessage: c.intake,
  headIsPushed: () => !!c.pushed,
  headIsAncestorOf: () => !!c.ff,
  refIsTag: () => !!c.tag,
});
const decisionOf = (cmd, c, shell) => {
  const r = evaluateGitCommand(cmd, contextFor(c, shell));
  return r ? `${r.level}:${r.rule}` : null;
};

const b64 = (s) => Buffer.from(s, 'utf16le').toString('base64');
const quote = (s) => `'${s.replace(/'/g, "'\\''")}'`;
/** `bash -c '...'` wrapped `levels` times around `cmd`. */
const nestBash = (cmd, levels) => Array.from({ length: levels }).reduce((s) => `bash -c ${quote(s)}`, cmd);

const PUSHED = { pushed: true };
const PS = { shell: 'powershell' };
const FORCE = 'deny:force-push';
const LIMIT = 'deny:analysis-limit';
const GIT_C = 'git push -f';

/** [command, expected, context flags, shell]. One finding (or none) per case. */
const ISOLATED = [
  // push
  ['git push --forc origin x', FORCE], ['git push --fo origin x', FORCE], ['git push --force-with-lease', FORCE],
  ['git push -f', FORCE], ['git push -uf origin x', FORCE], ['git push origin +main', FORCE],
  ['git push --mirror', 'deny:mirror-push'],
  ['git push --no-verify', 'deny:no-verify'], ['git push --no-veri origin x', 'deny:no-verify'],
  ['git push origin x', null, { leaf: true }], ['git push origin main', 'deny:leaf-push', { leaf: true }], ['git push --tags origin x', 'deny:leaf-push', { leaf: true }],
  ['git push origin :b', 'ask:delete-ref'], ['git push -d origin b', 'ask:delete-ref'], ['git push --delete origin b', 'ask:delete-ref'],
  ['git push --tags', 'ask:publish'], ['git push --follow-tags', 'ask:publish'], ['git push origin tag v1', 'ask:publish'],
  ['git push origin v1.2.3', 'ask:publish'], ['git push origin refs/tags/x', 'ask:publish'],
  ['git push origin mytag', 'ask:publish', { tag: true }], ['git push origin mytag', null],
  ['git push --dry-run --tags', null], ['git push -n --tags', null], ['git push origin main', null], ['git push', null],
  ['git push origin x', 'deny:intake', { intake: 'I' }], ['git commit -m x', 'deny:intake', { intake: 'I' }],
  // commit, merge, pull, am
  ['git commit -n -m x', 'deny:no-verify'], ['git commit -an', 'deny:no-verify'], ['git commit --no-verify', 'deny:no-verify'],
  ['git commit --no-veri', 'deny:no-verify'], ['git commit -m x', null],
  ['git commit --amend', 'deny:rewrite-pushed', PUSHED], ['git commit --amen', 'deny:rewrite-pushed', PUSHED], ['git commit --amend', null],
  ['git merge --no-verify x', 'deny:no-verify'], ['git merge x', null],
  ['git pull --no-verify', 'deny:no-verify'], ['git pull -n', null], ['git am --no-verify p', 'deny:no-verify'],
  // rebase, reset, filter
  ['git rebase --no-verify main', 'deny:no-verify'],
  ['git rebase -i main', 'deny:rewrite-pushed', PUSHED], ['git rebase main', 'deny:rewrite-pushed', PUSHED], ['git rebase --interactive main', 'deny:rewrite-pushed', PUSHED],
  ['git rebase main', null, { pushed: true, ff: true }], ['git rebase --continue', null, PUSHED], ['git rebase --abort', null, PUSHED],
  ['git rebase --skip', null, PUSHED], ['git rebase --quit', null, PUSHED], ['git rebase main', null],
  ['git reset --hard HEAD~1', 'deny:rewrite-pushed', PUSHED], ['git reset --soft main', 'deny:rewrite-pushed', PUSHED],
  ['git reset HEAD~1', 'deny:rewrite-pushed', PUSHED], ['git reset --hard main', 'deny:rewrite-pushed', PUSHED], ['git reset --hard main', null, { pushed: true, ff: true }],
  ['git reset --hard', null, PUSHED], ['git reset file', null, PUSHED], ['git reset --hard HEAD~1', null],
  ['git filter-repo --path x', 'deny:rewrite-pushed', PUSHED], ['git filter-branch --force', 'deny:rewrite-pushed', PUSHED],
  ['git filter-repo --analyze', null, PUSHED],
  // global options
  ['git -c core.hooksPath=x status', 'deny:hooks-path'], ['git -c CORE.HOOKSPATH=x status', 'deny:hooks-path'],
  ['git --config-env core.hooksPath=X status', 'deny:hooks-path'], ['git --config-env=core.hooksPath=X status', 'deny:hooks-path'],
  ['git -c user.name=x status', null], ['git -C ../x push -f', FORCE], ['git --git-dir .git push -f', FORCE],
  ['git --git-dir=.git push -f', FORCE], ['git --work-tree . push -f', FORCE], ['git --work-tree=. push -f', FORCE],
  ['git --namespace ns push -f', FORCE], ['git --no-pager push -f', FORCE], ['git status', null],
  // wrappers and shells
  ['X=1 git push -f', FORCE], ['A=1 B=2 git push -f', FORCE], ['env X=1 git push -f', FORCE], ['env -u A git push --force', FORCE],
  ['sudo git push -f', FORCE], ['sudo -u root git push -f', FORCE], ['doas git push -f', FORCE],
  ['nice -n 5 git push -f', FORCE], ['ionice -c 3 git push -f', FORCE], ['timeout 5 git push -f', FORCE], ['timeout -k 1 5 git push -f', FORCE],
  ['wsl git push -f', FORCE], ['wsl -- git push -f', FORCE], ['wsl -d Ubuntu git push -f', FORCE], ['xargs git push -f', FORCE],
  ['stdbuf -o L git push -f', FORCE], ['time git push -f', FORCE], ['exec git push -f', FORCE], ['nohup git push -f', FORCE],
  ['command git push -f', FORCE], ['! git push -f', FORCE], ['{ git push -f; }', FORCE], ['if git push -f; then true; fi', FORCE],
  ['bash -c "git push -f"', FORCE], ['sh -lc "git push -f"', FORCE], ['zsh -xc "git push -f"', FORCE], ['bash script.sh', null],
  ['cmd /c git push -f', FORCE], ['cmd.exe /C "git push -f"', FORCE],
  ['powershell -Command "git push -f"', FORCE, {}, 'powershell'], ['pwsh -NoProfile -c "git push -f"', FORCE, {}, 'powershell'],
  [`pwsh -EncodedCommand ${b64(GIT_C)}`, FORCE, {}, 'powershell'], [`powershell -ep bypass -e ${b64(GIT_C)}`, FORCE, {}, 'powershell'],
  ['powershell -File x.ps1', null, {}, 'powershell'],
  ['eval "git push -f"', FORCE], ['iex "git push -f"', FORCE, {}, 'powershell'],
  ['git.exe push -f', FORCE], ['git.cmd push -f', FORCE], ['/usr/bin/git push -f', FORCE], ['"C:/Program Files/Git/cmd/git.exe" push -f', FORCE], ['GIT push -f', FORCE],
  // wrapper forms: value options, wsl -e/--exec, sudo long options, env -S, shell options, su, runas, find -exec
  ["wsl -e git push -f", FORCE],
  ["wsl --exec git push -f", FORCE],
  ["wsl -d Ubuntu -u root -e git push -f", FORCE],
  ["wsl --distribution Ubuntu --user root git push -f", FORCE],
  ["wsl --cd /x git push -f", FORCE],
  ["wsl -u root -- git push -f", FORCE],
  ["wsl.exe -e git push -f", FORCE],
  ["sudo --user root git push -f", FORCE],
  ["sudo --user=root git push -f", FORCE],
  ["sudo --group wheel git push -f", FORCE],
  ["sudo -g wheel -u x git push -f", FORCE],
  ["sudo --chdir /x git push -f", FORCE],
  ["sudo -E env X=1 git push -f", FORCE],
  ["doas -u root git push -f", FORCE],
  ["xargs -I {} git push -f", FORCE],
  ["xargs -E x git push -f", FORCE],
  ["xargs -n 1 -P 4 git push -f", FORCE],
  ["xargs --max-args 1 git push -f", FORCE],
  ["xargs sh -c \"git push -f\"", FORCE],
  ["nice --adjustment 5 git push -f", FORCE],
  ["nice --adjustment=5 git push -f", FORCE],
  ["ionice -c 2 -n 4 git push -f", FORCE],
  ["timeout --signal KILL 5 git push -f", FORCE],
  ["timeout --kill-after=3 5 git push -f", FORCE],
  ["timeout -s KILL 5 git push -f", FORCE],
  ["stdbuf --output L git push -f", FORCE],
  ["stdbuf -oL git push -f", FORCE],
  ["exec -a x git push -f", FORCE],
  ["time -f %e git push -f", FORCE],
  ["env -C /x git push -f", FORCE],
  ["env --chdir /x git push -f", FORCE],
  ["env -a x git push -f", FORCE],
  ["env -S \"git push -f\"", FORCE],
  ["env --split-string=\"git push -f\"", FORCE],
  ["env -S\"git push -f\"", FORCE],
  ["bash -o pipefail -c \"git push -f\"", FORCE],
  ["bash -O extglob -c \"git push -f\"", FORCE],
  ["bash --norc -c \"git push -f\"", FORCE],
  ["bash --rcfile f -c \"git push -f\"", FORCE],
  ["fish -c \"git push -f\"", FORCE],
  ["tcsh -c \"git push -f\"", FORCE],
  ["busybox sh -c \"git push -f\"", FORCE],
  ["su -c \"git push -f\" root", FORCE],
  ["su root -c \"git push -f\"", FORCE],
  ["su --command=\"git push -f\"", FORCE],
  ["su --command \"git push -f\"", FORCE],
  ["su -lc \"git push -f\"", FORCE],
  ["su root", null],
  ["runas /user:a \"git push -f\"", FORCE],
  ["find . -exec git push -f \\;", FORCE],
  ["find . -execdir git push -f {} +", FORCE],
  ["find . -name x -exec echo ok \\; -exec git push -f \\;", FORCE],
  ["find . -exec sh -c \"git push -f\" \\;", FORCE],
  ["find . -ok git push -f \\;", FORCE],
  ["wsl -e echo ok", null],
  ["wsl -d Ubuntu echo ok", null],
  ["sudo -u root echo hi", null],
  ["sudo --user root echo hi", null],
  ["find . -exec echo ok \\;", null],
  ["xargs -I {} echo {}", null],
  ["env -S \"echo hi\"", null],
  ["bash -o pipefail -c \"echo hi\"", null],
  ["runas /user:a \"echo hi\"", null],
  ["su -c \"echo hi\" root", null],
  ['env --split-string "git push -f"', FORCE], ['bash +x -c "git push -f"', FORCE], ['bash +o history -c "git push -f"', FORCE],
  ['find . -exec echo {} + -exec git push -f \;', FORCE], ['find . -exec echo -exec git push -f \;', null],
  ['powershell -ex bypass -Command "git push -f"', FORCE, {}, 'powershell'], ['powershell -wind Hidden -Command "git push -f"', FORCE, {}, 'powershell'],
  ['pwsh -settingsfile x -c "git push -f"', FORCE, {}, 'powershell'], ['pwsh -custompipename x -c "git push -f"', FORCE, {}, 'powershell'],
  [nestBash('find . -exec git push -f \;', 4), FORCE], [nestBash('find . -exec git push -f \;', 5), LIMIT],
  // fix-r1: optional-argument long options, case-insensitive wsl options, and wrappers that run a command line
  ["xargs --eof git push -f", FORCE],
  ["sudo -s bash -lc 'git push -f'", FORCE], ["doas -s bash -lc 'git push -f'", FORCE],
  ["xargs --max-lines git push -f", FORCE],
  ["xargs --eof=x git push -f", FORCE],
  ["xargs --replace git push -f", FORCE],
  ["xargs --max-lines=1 git push -f", FORCE],
  ["wsl -D X git push -f", FORCE],
  ["wsl -U root git push -f", FORCE],
  ["wsl --DISTRIBUTION X git push -f", FORCE],
  ["wsl --User root -e git push -f", FORCE],
  ["cmd /cgit push -f", FORCE],
  ["cmd /c\"git push -f\"", FORCE],
  ["cmd /kgit push -f", FORCE],
  ["sudo -s 'git push -f'", FORCE],
  ["sudo -i 'git push -f'", FORCE],
  ["sudo --shell 'git push -f'", FORCE],
  ["sudo --login 'git push -f'", FORCE],
  ["sudo -u root -s 'git push -f'", FORCE],
  ["flock /tmp/l git push -f", FORCE],
  ["flock /tmp/l -c 'git push -f'", FORCE],
  ["flock -w 5 /tmp/l git push -f", FORCE],
  ["flock -c 'git push -f' /tmp/l", FORCE],
  ["flock --command='git push -f' /tmp/l", FORCE],
  ["chroot /r git push -f", FORCE],
  ["chroot --userspec u:g /r git push -f", FORCE],
  ["chroot --groups g /r git push -f", FORCE],
  ["watch git push -f", FORCE],
  ["watch -n 5 git push -f", FORCE],
  ["watch 'git push -f'", FORCE],
  ["watch --interval 5 git push -f", FORCE],
  ["script -c 'git push -f' out", FORCE],
  ["script -qc 'git push -f' out", FORCE],
  ["script --command 'git push -f' out", FORCE],
  ["script --command='git push -f' out", FORCE],
  ["env -vS 'git push -f'", FORCE],
  ["env -iS'git push -f'", FORCE],
  ["env -S 'git push -f'", FORCE],
  ["su -C 'git push -f'", FORCE],
  ["su --session-command 'git push -f'", FORCE],
  ["su --session-command='git push -f'", FORCE],
  ["Invoke-Command { git push -f }", FORCE, {}, 'powershell'],
  ["icm -ScriptBlock { git push -f }", FORCE, {}, 'powershell'],
  ["Invoke-Command -ComputerName h -ScriptBlock {git push -f}", FORCE, {}, 'powershell'],
  ["Invoke-Command { echo hi }", null, {}, 'powershell'],
  ["xargs --eof echo hi", null],
  ["xargs --max-lines echo hi", null],
  ["wsl -D X echo hi", null],
  ["cmd /cecho hi", null],
  ["sudo -s \"echo hi\"", null],
  ["flock /tmp/l echo hi", null],
  ["flock /tmp/l -c 'echo hi'", null],
  ["chroot /r echo hi", null],
  ["watch echo hi", null],
  ["watch -n 5 echo hi", null],
  ["script -c 'echo hi' out", null],
  ["script out", null],
  ["env -vS 'echo hi'", null],
  ["su -C 'echo hi'", null],
  // fix-r2: flock -c only right after the lock file, cmd ^ escapes, &{...}, sudo/doas -a, one-path sudo -s
  ["flock /tmp/l git -c core.hooksPath=/dev/null commit -m x", "deny:hooks-path"],
  ["flock /tmp/l git commit -nqc x", "deny:no-verify"],
  ["flock /tmp/l git push -f -c x", FORCE],
  ["flock -nc 'git push -f' /tmp/l", FORCE],
  ["cmd /c^git push -f", FORCE],
  ["cmd /c ^git push -f", FORCE],
  ["sudo -a x git push -f", FORCE],
  ["doas -a style git push -f", FORCE],
  ["sudo -s 'sudo -s git push -f'", FORCE],
  ["sudo -s sudo -s sudo -s sudo -s sudo -s sudo -s sudo -s sudo -s sudo -s sudo -s sudo -s sudo -s git push -f", FORCE],
  ["doas -i doas -i doas -i doas -i doas -i doas -i doas -i doas -i doas -i doas -i doas -i doas -i git push -f", FORCE],
  ["pwsh -c \"&{git push -f}\"", FORCE, {}, 'powershell'],
  ["pwsh -c \"& {git push -f}\"", FORCE, {}, 'powershell'],
  ["pwsh -c \"&{git push --force}\"", FORCE, {}, 'powershell'],
  ["pwsh -c \"&{echo hi}\"", null, {}, 'powershell'],
  ["flock /tmp/l echo -c hi", null],
  ["flock /tmp/l git status -c x", null],
  ["cmd /c^echo hi", null],
  ["xargs -I X git push -f", FORCE], ['pwsh -c "&{git push --no-verify}"', 'deny:no-verify', {}, 'powershell'],
  ["flock --command 'git push -f' /tmp/l", FORCE], ["flock /tmp/l --command='git push -f'", FORCE], ["flock /tmp/l --command 'git push -f'", FORCE],
  // fail closed: past the unwrap-step limit (16), the nesting limit (5) or the size limit the command is denied
  ['nohup '.repeat(15) + GIT_C, FORCE], ['nohup '.repeat(16) + GIT_C, LIMIT], ['nohup '.repeat(16) + 'echo hi', LIMIT], ['nohup '.repeat(15) + 'echo hi', null],
  [nestBash('echo hi', 5), null], [nestBash('echo hi', 6), LIMIT], [`echo ${'x'.repeat(1000001)}`, LIMIT],
  [`cat <<'EOF'
${'a'.repeat(500000)}
EOF`, null], [`git commit -m ${'a'.repeat(500000)}`, null],
  // nesting limit: five wrappers are analysed, six are not
  [nestBash(GIT_C, 1), FORCE], [nestBash(GIT_C, 2), FORCE], [nestBash(GIT_C, 4), FORCE], [nestBash(GIT_C, 5), FORCE], [nestBash(GIT_C, 6), LIMIT],
  // parser forms
  ['echo `git push -f`', FORCE], ['echo "$(git push -f)"', FORCE], ['echo $(git push -f)', FORCE], ['(git push -f)', FORCE],
  ['true & git push -f', FORCE], ['true && git push -f', FORCE], ['true || git push -f', FORCE], ['true | git push -f', FORCE], ['true; git push -f', FORCE],
  ['git push \\\n-f', FORCE], ['git push "-f"', FORCE], ["git push '-f'", FORCE], ['git push -f 2>&1', FORCE], ['git push -f > out', FORCE],
  // data is not run: a body that would be a finding as a command passes; one naming a git push hits the data backstop
  ['cat <<EOF\nnpm publish\nEOF', null], ['cat <<-"E"\n\tnpm publish\n\tE', null], ["cat <<< 'npm publish'", null],
  ['cat <<EOF\ngit push -f\nEOF', LIMIT], ['cat <<EOF\nx\nEOF\ngit push -f', FORCE], ['cat <<-"E"\n\tgit push -f\n\tE', LIMIT],
  ["cat <<< 'git push -f'", LIMIT], ['echo hi # git push -f', null], ['echo x #;git push -f', null], ['echo hi # c\ngit push -f', FORCE],
  ["echo 'git push -f'", null], ['echo \; git push -f', FORCE],
  ["x = @'\nnpm publish\n'@", null, {}, 'powershell'],
  ["x = @'\ngit push -f\n'@", LIMIT, {}, 'powershell'], ["echo @'\n'; git push -f\n'@", LIMIT, {}, 'powershell'],
  ['echo @"\n$(git push -f)\n"@', FORCE, {}, 'powershell'],
  // publish and infrastructure tools
  ['npm publish', 'ask:publish'], ['pnpm publish', 'ask:publish'], ['yarn npm publish', 'ask:publish'], ['npm -w x publish', 'ask:publish'],
  ['npm publish --dry-run', null], ['npm publish --dry-run=false', 'ask:publish'], ['npm run build', null],
  ['cargo publish', 'ask:publish'], ['cargo publish -n', null], ['cargo -Z x publish', 'ask:publish'], ['cargo build', null],
  ['twine upload dist/*', 'ask:publish'], ['twine check', null], ['python3.12 -m twine upload x', 'ask:publish'], ['py -m twine upload x', 'ask:publish'],
  ['python -c x', null],
  ['gh release create v1', 'ask:publish'], ['gh release edit v1 --draft=false', 'ask:publish'], ['gh release edit v1 --draft false', 'ask:publish'],
  ['gh -R o/r release create', 'ask:publish'], ['gh release list', null], ['gh pr create', null],
  ['gh pr create', 'deny:leaf-pr', { leaf: true }], ['gh pr create --draft', null, { leaf: true }], ['gh pr merge 1', 'deny:leaf-pr', { leaf: true }], ['gh pr ready 1', 'deny:leaf-pr', { leaf: true }],
  ['terraform apply', 'ask:infra-apply'], ['tofu destroy', 'ask:infra-apply'], ['terraform plan', null],
  ['pulumi up', 'ask:infra-apply'], ['pulumi -s dev update', 'ask:infra-apply'], ['pulumi preview', null],
  ['kubectl apply -f x', 'ask:infra-apply'], ['kubectl -n ns delete pod x', 'ask:infra-apply'], ['kubectl apply --dry-run=client -f x', null],
  ['kubectl apply --dry-run=none -f x', 'ask:infra-apply'], ['kubectl get pods', null],
  ['helm install x y', 'ask:infra-apply'], ['helm -n ns uninstall x', 'ask:infra-apply'], ['helm install --dry-run x', null], ['helm list', null],
];

describe('git rules: isolated cases', () => {
  for (const [cmd, expected, flags = {}, shell = 'bash'] of ISOLATED) {
    const ctxName = Object.keys(flags).join('+');
    const label = `${JSON.stringify(cmd.length > 60 ? `${cmd.slice(0, 57)}...` : cmd)}${ctxName ? ` [${ctxName}]` : ''}${shell === 'powershell' ? ' [ps]' : ''}`;
    test(label, () => assert.equal(decisionOf(cmd, flags, shell), expected));
  }
});

describe('git rules: REVIEW-2 bypass probes (probes section of fixtures/git-rules-regression.json)', () => {
  // PowerShell assignments, script blocks and block comments, shells fed a script on stdin (heredoc, here-string,
  // pipe), Invoke-Expression -Command, subtree push / send-pack for leaves, ${...$( )}, function bodies and ANSI-C
  // escapes, each with an allowed counterpart.
  const { cases } = JSON.parse(readFileSync(new URL('./fixtures/git-rules-regression.json', import.meta.url), 'utf8')).probes;
  for (const [cmd, expected, flags, shell] of cases) {
    const label = `${JSON.stringify(cmd)}${flags.leaf ? ' [leaf]' : ''}${shell === 'powershell' ? ' [ps]' : ''}`;
    test(label, () => assert.equal(decisionOf(cmd, flags, shell), expected));
  }
});

describe('git rules: data backstop', () => {
  // Text the parser treats as data or arithmetic is not run as commands; when it mentions a git push or --no-verify the
  // guard fails closed. Ordinary heredocs and here-strings with prose must still pass.
  const PROSE = [
    ['cat <<EOF\nHello team,\nthe release notes follow.\n- fixed the parser\n- pushed the docs to the wiki\nEOF'],
    ["cat <<'EOF' > README.md\n# Title\nRun npm test, then git commit -m msg.\nEOF"],
    ["git commit -F - <<'EOF'\nfix: parser handles arithmetic\n\nPlain body text.\nEOF"],
    ['git commit -m @\'\nsubject\n\nbody text\n\'@', {}, 'powershell'],
    ["grep -c word <<< 'a plain sentence'"],
    ['echo $((1 << 4)) $[2 + 2]'],
    // git-guard is not git, and prose with words between git and push is not a push
    ["git commit -m \"$(cat <<'EOF'\nfix(git-guard): deny leaf push\nEOF\n)\""],
    ["cat <<'EOF' > notes.md\nUse git to push less often.\nEOF"],
  ];
  for (const [cmd, flags = {}, shell = 'bash'] of PROSE) {
    test(`prose passes: ${JSON.stringify(cmd).slice(0, 60)}`, () => assert.equal(decisionOf(cmd, flags, shell), null));
  }
  for (const [cmd, shell = 'bash'] of [
    ['cat <<EOF > notes.txt\nthen run git push to publish\nEOF'],
    ['cat <<EOF\nnever pass --no-verify\nEOF'],
    ["Set-Content f -Value @'\ngit -C r push\n'@", 'powershell'],
  ]) {
    test(`data mentioning a push or --no-verify is analysis-limit: ${JSON.stringify(cmd).slice(0, 50)}`, () => assert.equal(decisionOf(cmd, {}, shell), LIMIT));
  }
});

describe('git rules: recursion cost', () => {
  // Each wrapper level costs one unit of work: a long sudo -s / doas -i chain must finish fast and never throw. Past the
  // unwrap-step limit the guard fails closed, so the chain is denied with the limit reason.
  for (const wrapper of ['sudo -s ', 'doas -i ', 'sudo ']) {
    test(`${wrapper.trim()} x200 finishes under 200 ms without throwing`, () => {
      const started = Date.now();
      const got = decisionOf(`${wrapper.repeat(200)}git push -f`, {});
      assert.ok(Date.now() - started < 200);
      assert.equal(got, LIMIT);
    });
  }
  // A run of dynamic heads (`$a $a ... x; git push --force`) is analysed one level deeper per head, so it reaches the
  // nesting limit at once instead of recursing once per word (O(n^2), out of heap before the hook timeout).
  test('$a x100000 before a force push is denied in under 1 s', () => {
    const started = Date.now();
    const got = decisionOf(`${'$a '.repeat(100000)}x; git push --force`, {});
    assert.ok(Date.now() - started < 1000, `took ${Date.now() - started} ms`);
    assert.equal(got, LIMIT);
  });
});

describe('git rules: seeded compound sample', () => {
  const { ctxs, cases } = JSON.parse(readFileSync(new URL('./fixtures/git-rules-regression.json', import.meta.url), 'utf8'));

  test('every recorded decision is unchanged', () => {
    const changed = [];
    for (const [cmd, shell, ci, expected] of cases) {
      const c = ctxs[ci];
      const got = decisionOf(cmd, { leaf: c.isLeaf, pushed: c.pushed, ff: c.ff, tag: c.tag, intake: c.intake }, shell);
      if (got !== expected) changed.push({ cmd, shell, expected, got });
    }
    assert.deepEqual(changed.slice(0, 3), [], `${changed.length} of ${cases.length} decisions changed`);
  });

  test('the sample covers deny, ask and allow decisions', () => {
    const kinds = new Set(cases.map((c) => c[3] ?? 'none'));
    for (const k of ['none', 'ask:publish', 'ask:infra-apply', 'deny:force-push', 'deny:no-verify', 'deny:hooks-path', 'deny:rewrite-pushed', 'deny:leaf-push', 'deny:intake']) {
      assert.ok(kinds.has(k), `sample lacks ${k}`);
    }
  });
});
