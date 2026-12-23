import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateGitCommand } from '../../scripts/hooks/lib/git-rules.mjs';
import { decisionOf, makeTmp, reasonOf, rmTmp, runHookScript } from './helpers.mjs';
import '../quiet-git.mjs';

describe('git-guard suite', () => {
  let tmp;
  let pushedRepo; // HEAD is contained in a remote-tracking branch
  let localRepo; // HEAD has a local-only commit on top of the pushed one
  let bareRemote;

  function git(cwd, ...args) {
    const r = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=', ...args], {
      cwd,
      encoding: 'utf8',
    });
    assert.equal(r.status, 0, `git ${args.join(' ')} failed: ${r.stderr}`);
    return r.stdout;
  }

  function commitFile(dir, file, msg) {
    fs.writeFileSync(path.join(dir, file), `${file}\n`);
    git(dir, 'add', file);
    git(dir, 'commit', '-q', '-m', msg);
  }

  function makeRepo(name, { extraLocalCommit, deep = false }) {
    const dir = path.join(tmp, name);
    fs.mkdirSync(dir);
    git(dir, 'init', '-q', '-b', 'main');
    git(dir, 'remote', 'add', 'origin', bareRemote);
    fs.writeFileSync(path.join(dir, 'a.txt'), 'a\n');
    git(dir, 'add', 'a.txt');
    git(dir, 'commit', '-q', '-m', 'first');
    git(dir, 'push', '-q', 'origin', `HEAD:refs/heads/${name}`);
    if (deep) {
      // second commit pushed; origin/side sits one commit behind; origin/fwd is one commit ahead of HEAD
      commitFile(dir, 'c2.txt', 'second');
      git(dir, 'push', '-q', 'origin', `HEAD:refs/heads/${name}`);
      git(dir, 'push', '-q', 'origin', 'HEAD~1:refs/heads/side');
      git(dir, 'checkout', '-q', '-b', 'tmp');
      commitFile(dir, 'c3.txt', 'third');
      git(dir, 'push', '-q', 'origin', 'HEAD:refs/heads/fwd');
      git(dir, 'checkout', '-q', 'main');
      git(dir, 'branch', '-q', '-D', 'tmp');
    }
    git(dir, 'fetch', '-q', 'origin');
    if (extraLocalCommit) {
      fs.writeFileSync(path.join(dir, 'b.txt'), 'b\n');
      git(dir, 'add', 'b.txt');
      git(dir, 'commit', '-q', '-m', 'local only');
    }
    return dir;
  }

  before(() => {
    tmp = makeTmp('doctrine-git-guard-');
    bareRemote = path.join(tmp, 'remote.git');
    fs.mkdirSync(bareRemote);
    git(bareRemote, 'init', '-q', '--bare', '-b', 'main');
    pushedRepo = makeRepo('pushed', { extraLocalCommit: false, deep: true });
    localRepo = makeRepo('local', { extraLocalCommit: true });
  });

  after(() => rmTmp(tmp));

  const ev = (cmd, o = {}) => evaluateGitCommand(cmd, { shell: 'bash', isLeaf: false, cwd: tmp, ...o });

  function expectDeny(cmd, rule, o) {
    const f = ev(cmd, o);
    assert.ok(f, `expected deny for: ${cmd}`);
    assert.equal(f.level, 'deny', `expected deny (got ${f.level}) for: ${cmd}`);
    if (rule) assert.equal(f.rule, rule, `rule for: ${cmd}`);
  }
  const expectAsk = (cmd, rule, o) => {
    const f = ev(cmd, o);
    assert.ok(f && f.level === 'ask', `expected ask for: ${cmd} (got ${JSON.stringify(f)})`);
    if (rule) assert.equal(f.rule, rule);
  };
  const expectAllow = (cmd, o) => {
    const f = ev(cmd, o);
    assert.equal(f, null, `expected allow for: ${cmd} (got ${JSON.stringify(f)})`);
  };

  describe('git guard: force pushes', () => {
    const cmds = [
      'git push --force',
      'git push -f',
      'git push origin main -f',
      'git push -f origin main',
      'git push --force-with-lease',
      'git push --force-with-lease=main:abc1234 origin main',
      'git push --force-if-includes',
      'git push origin +main',
      'git push origin +HEAD:main',
      'git push -fu origin topic',
      'git push -uf origin topic',
      'git push -nf origin topic',
      'git push --force --dry-run',
      'git push --forc',
      'git push --force-with',
      'git push --force-if',
      'git push --force-with-lease=main',
    ];
    for (const c of cmds) test(c, () => expectDeny(c, 'force-push'));

    test('git push --mirror', () => expectDeny('git push --mirror', 'mirror-push'));
  });

  describe('git guard: hook bypasses', () => {
    const cmds = [
      'git push --no-verify',
      'git commit --no-verify -m x',
      'git commit -n -m x',
      'git commit --no-veri -m x',
      'git push --no-veri',
      'git rebase --no-verif main',
      'git pull --no-verify',
      'git pull --rebase --no-verify',
      'git am --no-verify x.patch',
      'git -C . pull origin main --no-verify',
      'git commit -nm "x"',
      'git commit -anm x',
      'git commit -m x -n',
      'git commit -m "x" --no-verify',
      'git merge --no-verify topic',
      'git rebase --no-verify main',
      'git commit --amend --no-verify',
    ];
    for (const c of cmds) test(c, () => expectDeny(c, 'no-verify'));

    for (const c of ['git -c core.hooksPath=/dev/null commit -m x', 'git -c core.hooksPath=.nohooks push', 'git -c Core.HooksPath=x merge topic']) {
      test(c, () => expectDeny(c, 'hooks-path'));
    }
  });

  describe('git guard: wrapped, quoted and chained forms', () => {
    const cmds = [
      'bash -c "git push --force"',
      "sh -c 'git push -f'",
      'bash -lc "git push -f"',
      'bash -c "bash -c \'git push -f\'"',
      'cmd /c git push -f',
      'cmd /c "git push --force"',
      'cmd.exe /d /c "cd /d C:\\x && git push -f"',
      'powershell -Command "git push --force"',
      'pwsh -NoProfile -Command "git push -f"',
      'powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "git commit -n -m x"',
      'env GIT_TRACE=1 git push -f',
      'env -i FOO=bar git push -f',
      'command git push -f',
      'git.exe push -f',
      'GIT.EXE push -f',
      '/usr/bin/git push -f',
      '"C:\\Program Files\\Git\\cmd\\git.exe" push -f',
      'git -C /tmp/x push -f',
      'git -c user.name=x push -f',
      'git --git-dir=.git push -f',
      'git --no-pager push -f',
      'cd x && git push --force',
      'echo hi; git push -f',
      'true || git push -f',
      'echo hi | git push -f',
      'echo $(git push -f)',
      'echo `git push -f`',
      'echo "$(git push -f)"',
      'echo "`git push -f`"',
      'eval "git push -f"',
      'FOO=1 git push -f',
      'sudo git push -f',
      '(git push -f)',
      '{ git push -f; }',
      'if true; then git push -f; fi',
      'git push "--force"',
      "git push '-f'",
      'git "push" -f',
      'git push --force 2>&1',
      'git push --force > /dev/null',
      'git commit -m "$(cat <<\'EOF\'\nmessage\nEOF\n)" && git push --force',
      'time git push -f',
      'xargs git push -f',
      'echo origin | xargs -I {} git push -f {}',
      'git \\\n push -f',
    ];
    for (const c of cmds) test(JSON.stringify(c), () => expectDeny(c));

    test('PowerShell forms', () => {
      const ps = (c) => expectDeny(c, undefined, { shell: 'powershell' });
      ps('& git push -f');
      ps('& "C:\\Program Files\\Git\\cmd\\git.exe" push --force');
      ps('git push --force; Write-Host done');
      ps("git commit -m 'x' --no-verify");
      ps('Invoke-Expression "git push -f"');
      ps('iex "git push -f"');
      ps('git push `--force');
      ps('$x = $(git push -f)');
      ps('cmd /c "git push -f"');
      ps('powershell -EncodedCommand ' + Buffer.from('git push --force', 'utf16le').toString('base64'));
      ps('pwsh -e ' + Buffer.from('git commit -n -m x', 'utf16le').toString('base64'));
    });
  });

  describe('git guard: ask (root) and deny (leaf) for ref deletion', () => {
    for (const c of ['git push --delete origin topic', 'git push -d origin topic', 'git push origin :topic', 'git push origin :refs/heads/topic']) {
      test(`${c} asks for root`, () => expectAsk(c, 'delete-ref'));
      test(`${c} is denied for a leaf`, () => expectDeny(c, 'leaf-push', { isLeaf: true }));
    }
  });

  describe('git guard: history rewrites of pushed commits', () => {
    const rewrites = [
      'git commit --amend',
      'git commit --amend -m new',
      'git rebase origin/side',
      'git rebase -i HEAD~2',
      'git reset --hard HEAD~1',
      'git reset --soft HEAD~1',
      'git reset --mixed HEAD~1',
      'git reset --hard origin/side',
      'git reset HEAD~1',
      'git filter-branch --env-filter true',
      'git filter-repo --path x',
      'git -C . commit --amend',
    ];
    for (const c of rewrites) {
      test(`denied when HEAD is pushed: ${c}`, () => expectDeny(c, 'rewrite-pushed', { cwd: pushedRepo }));
    }
    for (const c of rewrites) {
      test(`allowed when HEAD is unpushed: ${c}`, () => {
        // keep the pushed-ness real: use the repo whose HEAD is a local-only commit
        expectAllow(c, { cwd: localRepo });
      });
    }
    const alwaysAllowed = [
      'git rebase --continue',
      'git rebase --abort',
      'git rebase --skip',
      'git reset --hard',
      'git reset --hard HEAD',
      'git reset HEAD file.txt',
      'git reset -- a.txt',
      'git filter-repo --analyze',
      'git commit -m "plain commit"',
      'git log --oneline',
    ];
    for (const c of alwaysAllowed) test(`allowed even when HEAD is pushed: ${c}`, () => expectAllow(c, { cwd: pushedRepo }));

    // F2: fast-forward-only operations rewrite nothing
    for (const c of [
      'git reset --hard origin/fwd',
      'git reset --soft origin/fwd',
      'git reset --hard origin/pushed',
      'git rebase origin/fwd',
      'git rebase --autostash origin/fwd',
      'git rebase main',
    ]) {
      test(`allowed when HEAD is pushed but the target is a descendant of HEAD (fast-forward): ${c}`, () => expectAllow(c, { cwd: pushedRepo }));
    }
    for (const c of ['git rebase --onto origin/fwd origin/side', 'git rebase -i origin/fwd', 'git rebase origin/fwd origin/side', 'git reset --hard origin/fwd HEAD~1', 'git rebase --force-rebase origin/fwd']) {
      test(`still denied (not a plain fast-forward): ${c}`, () => expectDeny(c, 'rewrite-pushed', { cwd: pushedRepo }));
    }
    test('rebase without a positional fast-forwards to the upstream (@{u}) when behind, denies when diverged', () => {
      git(pushedRepo, 'branch', '-q', '--set-upstream-to=origin/fwd', 'main');
      try {
        expectAllow('git rebase', { cwd: pushedRepo });
        expectAllow('git rebase --autostash', { cwd: pushedRepo });
        git(pushedRepo, 'branch', '-q', '--set-upstream-to=origin/side', 'main');
        expectDeny('git rebase', 'rewrite-pushed', { cwd: pushedRepo });
      } finally {
        git(pushedRepo, 'branch', '--unset-upstream', 'main');
      }
    });
    test('rebase without a positional and without an upstream fails open', () => expectAllow('git rebase', { cwd: pushedRepo }));
    test('an unresolvable target fails open', () => expectAllow('git reset --hard nosuchref', { cwd: pushedRepo }));

    // F3: long-option abbreviations
    for (const c of ['git commit --amen', 'git commit --am -m x', 'git rebase --interactive', 'git reset --har origin/side']) {
      test(`abbreviated options are resolved: ${c}`, () => expectDeny(c, 'rewrite-pushed', { cwd: pushedRepo }));
    }

    test('git -C <dir> selects the repository that is checked', () => {
      expectDeny(`git -C "${pushedRepo}" commit --amend`, 'rewrite-pushed', { cwd: tmp });
      expectAllow(`git -C "${localRepo}" commit --amend`, { cwd: tmp });
    });

    test('a directory that is not a repository is treated as unpushed', () => {
      expectAllow('git commit --amend', { cwd: tmp });
    });
  });

  describe('git guard: allowed commands', () => {
    const cmds = [
      'git push',
      'git push -u origin feat/x',
      'git push origin main',
      'git push -n',
      'git push --dry-run',
      'git push origin HEAD:refs/heads/topic',
      'git commit -m "fix -f --no-verify"',
      'git commit -uno -m x',
      'git pull',
      'git pull -n',
      'git pull --no-stat',
      'git pull --rebase origin main',
      'git pull -s ours --no-ff',
      'git pull -X theirs',
      'git am x.patch',
      'git am --3way x.patch',
      'git cherry-pick -n abc',
      'git revert -n abc',
      'git commit -u -m x',
      'git commit -S -m x',
      'git commit --mess "-n"',
      'git commit --untracked-files=no -m x',
      'git commit --amend --no-edit',
      'git push --no-follow-tags',
      "git commit -m 'git push --force'",
      'git commit -m "x" -m "-n"',
      'git commit -m -n',
      'git commit -am "msg"',
      'git commit -F msg.txt',
      'echo "git push --force"',
      "echo 'git push -f' > note.txt",
      'grep -rn "git push --force" .',
      'cat <<\'EOF\'\nnpm publish --force\nEOF',
      'git commit -m "$(cat <<\'EOF\'\nmention npm publish and git commit -n in text\nEOF\n)"',
      'git log -n 5',
      'git tag -n',
      'git status',
      'git diff --no-index a b',
      'git merge main',
      'git config user.name x',
      'git fetch --force',
      'git checkout -f main',
      'git clean -fd',
      'git stash push -m "wip -n"',
      'git rebase --help',
      'ls -f',
      'echo force-push',
      'git help push',
      '# git push --force',
      'echo ok # git push -f',
      'bash -c "echo git push -f"',
      'bash script.sh --force',
      'git --version',
      '',
      '   ',
    ];
    for (const c of cmds) test(JSON.stringify(c), () => expectAllow(c, { cwd: localRepo }));
  });

  describe('git guard: leaf-only push denial', () => {
    for (const c of ['git push', 'git push --dry-run', 'git push origin main', 'bash -c "git push"', 'cd x && git push']) {
      test(`leaf denied: ${c}`, () => expectDeny(c, 'leaf-push', { isLeaf: true }));
      test(`root allowed: ${c}`, () => expectAllow(c));
    }
    for (const c of ['git status', 'git commit -m "work"', 'git add -A', 'git log -n 3', 'git branch -r --contains HEAD']) {
      test(`leaf allowed: ${c}`, () => expectAllow(c, { isLeaf: true, cwd: localRepo }));
    }
    test('universal rules still apply to a leaf and report the force rule', () => {
      expectDeny('git push --force', 'force-push', { isLeaf: true });
    });
  });

  describe('git guard: PowerShell here-strings and bash heredocs are data', () => {
    const ps = { shell: 'powershell' };
    const hs = (body, close = "'@") => `git commit -m @'\n${body}\n${close}`;

    test('apostrophe inside a here-string then "; git push" is a leaf push (no bypass)', () => {
      expectDeny(`${hs("fix: don't skip hooks")}; git push origin HEAD`, 'leaf-push', { ...ps, isLeaf: true });
    });
    test('apostrophe inside a here-string then a force push is denied for everyone', () => {
      expectDeny(`${hs("fix: don't skip hooks")}; git push --force origin main`, 'force-push', ps);
      expectDeny(`${hs("fix: don't skip hooks")}\ngit push -f`, 'force-push', ps);
    });
    test('apostrophe inside a here-string then a plain push is still allowed for root', () => {
      expectAllow(`${hs("fix: don't skip hooks")}; git push origin HEAD`, ps);
    });
    test('body mentioning commit -n or (npm publish) is data', () => {
      expectAllow(hs("fix: don't use git commit -n"), ps);
      expectAllow(hs('fix: revert (npm publish) advice\nand skip-hooks talk'), ps);
      expectAllow(hs("line one\n  '@ is not a terminator when indented"), ps);
    });
    test('here-string with CRLF line endings', () => {
      expectAllow(hs("don't use git commit -n").replace(/\n/g, '\r\n'), ps);
      expectDeny(`${hs("don't").replace(/\n/g, '\r\n')}; git push -f`, 'force-push', ps);
    });
    test('double-quoted here-string: body is data, but $( ) subexpressions run', () => {
      expectAllow('git commit -m @"\nsay npm publish, don\'t\n"@', ps);
      expectDeny('git commit -m @"\n$(git push -f)\n"@', 'force-push', ps);
    });
    test('@\' without a line break is an ordinary quote, not a here-string', () => {
      expectDeny("echo @'x'; git push -f", 'force-push', ps);
    });
    test('@\' in the middle of a word is a bareword plus a quote, not a here-string (PowerShell 5.1)', () => {
      expectDeny("echo a@'\n'; git push --force", 'force-push', ps);
      expectDeny("echo a@'\n'; git push origin HEAD", 'leaf-push', { ...ps, isLeaf: true });
      expectDeny('echo a@"\n"; git push -f', 'force-push', ps);
    });
    test('here-string at the start of a word after an option or assignment still opens', () => {
      expectAllow("git commit -m @'\nit's -n\n'@", ps);
      expectAllow("git commit --message=@'\nit's\n'@", ps);
    });
    test('here-string as a variable value or argument elsewhere', () => {
      expectDeny("$m = @'\nit's\n'@; git push --force", 'force-push', ps);
    });

    const bash = [
      // A heredoc body is data: commands in it do not run (npm publish would ask), whatever quotes it holds.
      ['git commit -F - <<EOF\nuse npm publish and don\'t\nEOF', null],
      ['git commit -F - <<-EOF\n\tuse npm publish\n\tEOF\n', null],
      ["git commit -F - <<'EOF'\nuse npm publish; don't (x\nEOF", null],
      ['git commit -F - <<"EOF"\nuse npm publish\nEOF', null],
      ['cat <<A <<B\nnpm publish\nA\nnpm publish\nB\n', null],
      ['git commit -m "$(cat <<\'EOF\'\nit\'s (npm publish) and )\nEOF\n)"', null],
      // Data backstop: data naming a git push or --no-verify fails closed (analysis-limit).
      ['git commit -F - <<EOF\nuse git push -f and don\'t\nEOF', 'analysis-limit'],
      ["git commit -F - <<'EOF'\nuse git push -f; don't (x\nEOF", 'analysis-limit'],
      ['cat <<A <<B\ngit push -f\nA\ngit push -f\nB\n', 'analysis-limit'],
      ['git commit -m "$(cat <<\'EOF\'\nmention --no-verify in text\nEOF\n)"', 'analysis-limit'],
      ["cat <<'EOF'\ngit push --force\nEOF", 'analysis-limit'],
      ['cat <<EOF && git push -f\nbody\nEOF', 'force-push'],
      ["cat <<'EOF'\nbody\nEOF\ngit push --force", 'force-push'],
      ['git commit -F - <<EOF\ndon\'t\nEOF\n; git push -f', 'force-push'],
    ];
    for (const [cmd, rule] of bash) {
      test(`heredoc ${JSON.stringify(cmd)}`, () => (rule ? expectDeny(cmd, rule) : expectAllow(cmd)));
    }
    test('heredoc then a leaf push', () => {
      expectDeny("git commit -F - <<'EOF'\ndon't\nEOF\ngit push", 'leaf-push', { isLeaf: true });
    });
  });

  describe('git guard: publish asks (root)', () => {
    const cmds = [
      'npm publish',
      'npm publish --access public',
      'npm --workspace pkg-a publish',
      'npm.cmd publish',
      'pnpm publish -r',
      'yarn publish',
      'yarn npm publish',
      'cargo publish',
      'cargo +nightly publish',
      'cargo -Z unstable-options publish',
      'twine upload dist/*',
      'python -m twine upload dist/*',
      'py -3 -m twine upload dist/*',
      'gh release create v1.2.0',
      'gh -R owner/repo release create v1.2.0 --notes x',
      'git push --tags',
      'git push origin --tags',
      'git push origin refs/tags/v1.2.0',
      'git push origin HEAD:refs/tags/v1.2.0',
      'git push origin tag v1.2.0',
      'git push origin v1.2.0',
      'git push origin main v1.2.3',
      'git push origin 2.0.1-rc.1',
      'gh release edit v1.2.0 --draft=false',
      'npm publish --dry-run=false',
      'cargo publish --dry-run=0',
      'git push --follow-tags',
      'git push --follow',
      'git push --follow-tags origin main',
      'bash -c "npm publish"',
      'cd pkg && cargo publish',
      'sudo npm publish',
    ];
    for (const c of cmds) test(c, () => expectAsk(c, 'publish'));
  });

  describe('git guard: infrastructure asks (root)', () => {
    const cmds = [
      'terraform apply',
      'terraform apply -auto-approve tfplan',
      'terraform -chdir=infra apply',
      'terraform destroy',
      'tofu apply',
      'pulumi up',
      'pulumi up --yes -s prod',
      'pulumi -C infra up',
      'pulumi update',
      'pulumi destroy',
      'kubectl apply -f deploy.yaml',
      'kubectl -n app apply -f deploy.yaml',
      'kubectl --context kind-local delete pod web-0',
      'kubectl replace -f deploy.yaml',
      'kubectl apply --dry-run=none -f deploy.yaml',
      'env KUBECONFIG=x kubectl apply -f y',
      'kubectl create deploy web --image=x',
      'kubectl patch deploy web -p {}',
      'kubectl apply --dry-run=false -f y',
      'helm install app ./chart',
      'helm -n prod upgrade app ./chart',
      'helm uninstall app',
      'helm rollback app 2',
    ];
    for (const c of cmds) test(c, () => expectAsk(c, 'infra-apply'));
  });

  describe('git guard: publish and infrastructure look-alikes are allowed', () => {
    const cmds = [
      'npm publish --dry-run',
      'pnpm publish --dry-run',
      'npm run publish',
      'npm install publish',
      'npm test',
      'cargo publish --dry-run',
      'cargo publish -n',
      'cargo build --release',
      'twine check dist/*',
      'python -m build',
      'python -m pip install twine',
      'gh release list',
      'gh release view v1',
      'gh pr create --fill',
      'git push',
      'git push origin feature:main',
      'git push origin HEAD:refs/heads/v1.2.0',
      'git push --dry-run --tags',
      'git push -n origin v1.2.0',
      'gh release edit v1 --notes x',
      'helm list',
      'helm upgrade --dry-run app ./chart',
      'helm template app ./chart',
      'kubectl create --dry-run=client deploy web',
      'git push -n --tags',
      'git tag v1.2.0',
      'terraform plan -out tfplan',
      'terraform init',
      'terraform show tfplan',
      'pulumi preview',
      'kubectl get pods',
      'kubectl diff -f deploy.yaml',
      'kubectl apply --dry-run=client -f deploy.yaml',
      'kubectl apply --dry-run=server -f deploy.yaml',
      'echo npm publish',
      'echo terraform apply',
      'grep -r "kubectl delete" docs',
    ];
    for (const c of cmds) test(JSON.stringify(c), () => expectAllow(c, { cwd: localRepo }));
  });

  describe('git guard: a pushed local tag asks', () => {
    test('a name that is a local tag asks; the same name as a branch does not', () => {
      expectAsk('git push origin release-candidate', 'publish', { refIsTag: (g, c, n) => n === 'release-candidate' });
      expectAllow('git push origin release-candidate', { refIsTag: () => false });
    });
    test('the default check reads the repository tags', () => {
      git(localRepo, 'tag', 'stable-build');
      try {
        expectAsk('git push origin stable-build', 'publish', { cwd: localRepo });
        expectAllow('git push origin main', { cwd: localRepo });
      } finally {
        git(localRepo, 'tag', '-d', 'stable-build');
      }
    });
  });

  describe('git guard: a leaf may push its own feature branch', () => {
    const leaf = { isLeaf: true, protectedBranches: new Set(['develop']) };
    for (const c of [
      'git push -u origin HEAD:refs/heads/feat/x',
      'git push origin HEAD:feat/x',
      'git push origin feat/x',
      'git push origin refs/heads/feat/x',
      'git push --set-upstream origin feat/x:feat/x',
      'git push --dry-run origin feat/x',
      'git -C /w push origin HEAD:refs/heads/node-1',
      'cd /w && git push -u origin HEAD:refs/heads/feat/x',
    ]) test(`leaf allowed: ${c}`, () => expectAllow(c, leaf));
    for (const c of [
      'git push origin main',
      'git push origin HEAD:main',
      'git push origin HEAD:refs/heads/main',
      'git push origin HEAD:refs/heads/MASTER',
      'git push origin HEAD:experimental',
      'git push origin HEAD:develop',
      'git push origin HEAD',
      'git push origin',
      'git push',
      'git push origin feat/x other',
      'git push origin feat/x:a:b',
      'git push --all origin',
      'git push --tags origin feat/x',
      'git push --follow-tags origin feat/x',
      'git push --delete origin feat/x',
      'git push -d origin feat/x',
      'git push origin :feat/x',
      'git push origin HEAD:refs/tags/v1.0.0',
      'git push origin HEAD:refs/for/main',
      'git push origin v1.2.3',
      'git push origin tag v1',
      'git push --prune origin feat/x',
      'git push --repo=https://example.invalid/x.git feat/x',
      'git push https://example.invalid/x.git feat/x',
      'git push -o ci.skip origin feat/x',
      'git push origin refs/heads/*:refs/heads/*',
      'git push origin HEAD:refs/heads/../main',
    ]) test(`leaf denied: ${c}`, () => expectDeny(c, 'leaf-push', leaf));
    // Bypasses found by the critic: ref-namespace shorthands, malformed names, other remotes and injected git config.
    for (const c of [
      'git push origin HEAD:heads/main', 'git push origin heads/main', 'git push origin HEAD:heads/develop', 'git push origin HEAD:tags/x',
      'git push origin HEAD:remotes/origin/x', 'git push origin HEAD:refs/heads/refs/heads/main', 'git push origin HEAD:Heads/Main',
      'git push origin HEAD:refs/heads//main', 'git push origin HEAD:refs/heads/./main', 'git push origin HEAD:main/', 'git push origin HEAD:./main',
      'git push origin HEAD:-main', 'git push origin HEAD:x.lock', 'git push origin HEAD:a/.b', 'git push origin HEAD:a.',
      'git push evil HEAD:feat/x', 'git push . HEAD:feat/x', 'git push .. HEAD:feat/x',
      'git -c remote.origin.url=https://x.invalid/r push origin feat/x', 'git -c url.https://x.invalid/.pushInsteadOf=o push origin feat/x',
      'git --config-env=remote.origin.url=V push origin feat/x',
      'GIT_CONFIG_COUNT=1 git push origin feat/x', 'env GIT_CONFIG_COUNT=1 git push origin feat/x', 'GIT_DIR=/x git push origin feat/x',
      'GIT_SSH_COMMAND=x git push origin feat/x',
    ]) test(`leaf denied: ${c}`, () => expectDeny(c, 'leaf-push', leaf));
    test('DOCTRINE_PUSH_REMOTES adds a remote', () => {
      process.env.DOCTRINE_PUSH_REMOTES = 'fork';
      try { expectAllow('git push fork feat/x', leaf); } finally { delete process.env.DOCTRINE_PUSH_REMOTES; }
    });
    for (const c of ['git push --force origin feat/x', 'git push origin +feat/x', 'git push --no-verify origin feat/x', 'git push --mirror origin']) {
      test(`leaf denied: ${c}`, () => expectDeny(c, null, leaf));
    }
    test('the default branch is read from the repository', () => {
      git(pushedRepo, 'symbolic-ref', 'refs/remotes/origin/HEAD', `refs/remotes/origin/pushed`);
      const ctx = { isLeaf: true, cwd: pushedRepo };
      const head = 'pushed';
      expectDeny(`git push origin HEAD:refs/heads/${head}`, 'leaf-push', ctx);
      expectAllow('git push origin HEAD:refs/heads/some-feature', ctx);
    });
    test('DOCTRINE_INTEGRATION_BRANCH is protected', () => {
      process.env.DOCTRINE_INTEGRATION_BRANCH = 'next, train';
      try {
        expectDeny('git push origin HEAD:refs/heads/Train', 'leaf-push', { isLeaf: true, cwd: tmp });
        expectAllow('git push origin HEAD:refs/heads/feat-y', { isLeaf: true, cwd: tmp });
      } finally {
        delete process.env.DOCTRINE_INTEGRATION_BRANCH;
      }
    });
    test('root is unaffected', () => {
      expectAllow('git push origin HEAD:refs/heads/main');
    });
  });

  describe('git guard: gh pr for a leaf', () => {
    for (const c of ['gh pr create --draft --title t --body b', 'gh pr create -d -t t', 'gh pr create --base main --draft --fill', 'gh pr list', 'gh pr view 3', 'gh pr checks 3', 'gh pr comment 3 -b x']) {
      test(`leaf allowed: ${c}`, () => expectAllow(c, { isLeaf: true }));
    }
    for (const c of [
      'gh pr create --recover --draft', 'gh pr create -wb --draft', 'gh pr create -fb --draft', 'gh pr create -eb --draft', 'gh pr create -ft --draft',
      'gh pr create --draft --draft', 'gh pr create -d --draft', 'gh pr create --draft --web', 'gh pr create --draft -w', 'gh -R o/r pr create --draft',
      'gh pr create --draft --repo o/r', 'gh pr create --draft --unknown', 'gh pr create --draft extra',
      'gh alias set m "pr merge"', 'gh api -X PUT repos/o/r/pulls/1/merge', 'gh api graphql -f query=x', 'gh api -XPUT repos/o/r/pulls/3/merge', 'gh api repos/o/r/merges -fbase=main -fhead=feat/x', 'gh api -XPOST repos/o/r/x', 'gh api -H x -XPATCH repos/o/r/pulls/3', 'gh api repos/o/r/x -Fbase=main', 'gh api --method=DELETE repos/o/r/x', 'gh api -XGETX repos/o/r/x', 'gh api repos/o/r/x -H "X-HTTP-Method-Override: PUT"', 'gh api repos/o/r/x --hostname evil.invalid', 'gh api repos/o/r/x repos/o/r/y', 'gh api', 'gh -Ro/r pr create --draft', 'gh api repos/o/r/pulls/1 --input f',
    ]) test(`leaf denied: ${c}`, () => expectDeny(c, 'leaf-pr', { isLeaf: true }));
    for (const c of ['gh api repos/o/r/pulls/1', 'gh api -X GET repos/o/r/issues', 'gh api -XGET repos/o/r/issues', 'gh api repos/o/r/pulls --paginate -q .[].number', 'gh api -H "Accept: application/json" repos/o/r', 'gh pr create -d -b x -B main --head feat/x']) test(`leaf allowed: ${c}`, () => expectAllow(c, { isLeaf: true }));
    for (const c of ['git remote add evil https://x.invalid/r', 'git remote set-url --push origin https://x.invalid/r', 'git remote rename origin o', 'git config remote.origin.pushurl https://x.invalid/r', 'git config url.https://x.invalid/.pushInsteadOf o', 'git config alias.p push', 'git config core.sshCommand x', 'git config include.path ../x', 'git config includeIf.gitdir:/a/.path ../x']) {
      test(`leaf denied: ${c}`, () => expectDeny(c, 'leaf-push', { isLeaf: true }));
      test(`root allowed: ${c}`, () => expectAllow(c));
    }
    for (const c of ['git remote -v', 'git remote show origin', 'git remote get-url origin', 'git config --get remote.origin.url', 'git config user.name']) test(`leaf allowed: ${c}`, () => expectAllow(c, { isLeaf: true }));
    for (const c of ['gh pr create --title t --body --draft', 'gh pr create -b --draft', 'gh pr create --draft --draft=false', 'gh pr create --draft=false --draft', 'gh pr create --draft=0', 'gh pr create --title t', 'gh pr create', 'gh pr create --draft=false', 'gh pr merge 3', 'gh pr merge 3 --squash', 'gh pr ready 3', 'gh pr ready', 'gh -R o/r pr merge 3', 'gh pr --repo o/r ready 3', 'bash -c "gh pr merge 3"', 'cd x && gh pr ready']) {
      test(`leaf denied: ${c}`, () => expectDeny(c, 'leaf-pr', { isLeaf: true }));
    }
    for (const c of ['gh pr create', 'gh pr merge 3', 'gh pr ready 3']) test(`root allowed: ${c}`, () => expectAllow(c));
  });

  // DCT-TRAIN 0.15.0 security gate F1/F2: bash drops a backslash before an ordinary character, expands globs, brace
  // lists and variables, and git runs aliases defined with -c. Every word a rule matches is read the way bash does,
  // and a word the guard cannot read fails closed for a subagent.
  describe('git guard: escaped, expanded and aliased words (leaf)', () => {
    const leaf = { isLeaf: true, protectedBranches: new Set() };
    const ps = { ...leaf, shell: 'powershell' };
    // F1: a backslash in a config key or a subtree verb.
    for (const c of [
      String.raw`git config re\mote.origin.pushurl https://x.invalid/r`,
      String.raw`git config ur\l.https://x.invalid/.insteadOf o`,
      String.raw`git config al\ias.p push`,
      String.raw`git config \remote.origin.url https://x.invalid/r`,
      String.raw`git config core.ssh\Command x`,
      String.raw`git config --add re\mote.origin.push HEAD:main`,
      String.raw`git config set re\mote.origin.pushurl https://x.invalid/r`,
      String.raw`git subtree p\ush -P d origin main`,
      String.raw`git subtree \push -P d origin main`,
      String.raw`git subtree -P d p\u\s\h origin main`,
      'git subtree --pre d push origin main',
      'git subtree --prefix=d push origin main',
      'git subtree -Pd push origin main',
      'git subtree -P d -- push origin main',
      String.raw`git config credential.helper x`,
      'git config credential.https://x.invalid.helper x',
      'git config protocol.ext.allow always',
      'git config core.gitProxy x',
      'git config core.askPass x',
      'git config core.editor x',
      'git config core.pager x',
      'git config pager.log x',
      'git config diff.external x',
      'git config gpg.program x',
      'git config filter.f.smudge x',
      'git config uploadpack.packObjectsHook x',
    ]) {
      test(`leaf denied: ${c}`, () => expectDeny(c, 'leaf-push', leaf));
    }
    // Words bash expands: variables, globs, brace lists; and PowerShell splats and array commas.
    for (const c of [
      'git config r*e.origin.pushurl https://x.invalid/r',
      'git config {remote,x}.origin.pushurl https://x.invalid/r',
      'git config remot?.origin.pushurl https://x.invalid/r',
      'git config $K https://x.invalid/r',
      'git config user.name "$NAME"',
      'git config --type=$T user.name x',
      'git subtree $V -P d origin main',
      'git subtree -m "$M" split -P d',
      'git {push,} origin HEAD:main',
      'git pus? origin HEAD:main',
      'git p[u]sh origin HEAD:main',
      'git $S origin HEAD:main',
      'git ${S} origin HEAD:main',
      'git -C $D push origin HEAD:refs/heads/feat/x',
      'git -$O alias.p=push p origin HEAD:main',
      'git -c user.name=$N status',
    ]) {
      test(`leaf denied: ${c}`, () => expectDeny(c, 'leaf-push', leaf));
    }
    for (const c of ['git @a', 'git push,origin,HEAD:main', 'git config @k https://x.invalid/r']) test(`leaf denied (PowerShell): ${c}`, () => expectDeny(c, 'leaf-push', ps));
    // A backslash anywhere in a leaf push's remote or refspec (bash reads orig\in as origin, PowerShell as a path).
    for (const c of [String.raw`git push origin HEAD:ma\in`, String.raw`git push orig\in HEAD:refs/heads/feat/x`, String.raw`git push origin HEAD:refs/heads/fe\at`]) {
      test(`leaf denied: ${c}`, () => expectDeny(c, 'leaf-push', leaf));
    }
    // F2: an alias, remote, url or command key set with -c / --config-env, also escaped.
    for (const c of [
      'git -c alias.p=push p origin HEAD:main',
      'git -c alias.p=push status',
      'git -c ALIAS.p=push p origin HEAD:main',
      String.raw`git -c al\ias.p=push p origin HEAD:main`,
      String.raw`git -\c alias.p=push p origin HEAD:main`,
      String.raw`git \-c alias.p=push p origin HEAD:main`,
      'git --config-env=alias.p=X p origin HEAD:main',
      'git --config-env alias.p=X p origin HEAD:main',
      'git -c remote.origin.pushurl=https://x.invalid/r status',
      'git -c url.https://x.invalid/.insteadOf=o fetch',
      'git -c core.sshCommand=x fetch',
      'git -c credential.helper=x fetch',
      'git -c include.path=../x status',
      'git -c includeIf.gitdir:/a/.path=../x status',
      'git -c protocol.ext.allow=always fetch',
    ]) {
      test(`leaf denied: ${c}`, () => expectDeny(c, 'leaf-push', leaf));
    }
    // The command name: bash reads gi\t as git; a glob or brace list in it is not known.
    for (const c of [String.raw`gi\t push origin HEAD:main`, String.raw`/usr/bin/gi\t push origin HEAD:main`, String.raw`git-pu\sh origin HEAD:main`, String.raw`\git push origin HEAD:main`]) {
      test(`leaf denied: ${c}`, () => expectDeny(c, 'leaf-push', leaf));
    }
    for (const c of ['g?t push origin HEAD:main', '{git,} push origin HEAD:main', 'git-{push,} origin HEAD:main', 'git-pus? origin HEAD:main', 'git-$S origin HEAD:main', 'g*t push origin HEAD:refs/heads/feat/x']) {
      test(`leaf denied: ${c}`, () => expectDeny(c, null, leaf));
    }
    // Still allowed for a leaf.
    for (const c of [
      'git push -u origin HEAD:refs/heads/feat/x',
      String.raw`git push --set-upst\ream origin HEAD:refs/heads/feat/x`,
      'git -c user.name=x -c user.email=a@b.invalid commit -m "a, b"',
      String.raw`git commit -m "fix C:\temp\x"`,
      String.raw`git -C C:\w status`,
      'git config user.name x',
      'git config user.email a@b.invalid',
      'git config --get remote.origin.url',
      String.raw`git config --get-regexp remote\..*`,
      'git config --list',
      String.raw`"C:\Program Files\Git\cmd\git.exe" push origin HEAD:refs/heads/feat/x`,
      'git log --format=%H -n 1',
    ]) test(`leaf allowed: ${c}`, () => expectAllow(c, leaf));
  });

  // Round 2 (R2-2, R2-3): a leaf runs only git's builtin subcommands, so an alias from the environment or a config file
  // the leaf wrote cannot run; --exec-path=, GIT_COMMON_DIR and proxy / ssh.variant config are denied like their peers.
  describe('git guard: builtin subcommands only, exec path and connection config (leaf)', () => {
    const leaf = { isLeaf: true, protectedBranches: new Set() };
    for (const c of [
      'git p origin HEAD:main',
      `export GIT_CONFIG_PARAMETERS="'alias.p'='push'"; git p origin HEAD:main`,
      'HOME=/tmp/h git p origin HEAD:main',
      'XDG_CONFIG_HOME=/tmp/x git p origin HEAD:main',
      'git Push origin HEAD:refs/heads/feat/x',
      'git PUSH origin HEAD:refs/heads/feat/x',
      'git st',
      'git lfs pull',
      'git subtree split -P d -b out',
      'git-p origin HEAD:main',
      'git -C /w p origin HEAD:main',
      'env git p origin HEAD:main',
      'GIT_COMMON_DIR=/tmp/c git status',
      'GIT_COMMON_DIR=/tmp/c git p origin HEAD:main',
      'git --exec-path=/tmp/e push origin HEAD:refs/heads/feat/x',
      String.raw`git --exec-pa\th=/tmp/e status`,
      'git -c http.proxy=http://x.invalid fetch',
      'git -c http.https://x.invalid.proxy=http://x.invalid fetch',
      'git -c ssh.variant=ssh fetch',
      'git config http.proxy http://x.invalid',
      'git config ssh.variant ssh',
    ]) test(`leaf denied: ${c}`, () => expectDeny(c, 'leaf-push', leaf));
    for (const c of [
      'git status', 'git log -n 1', 'git diff --stat', 'git add -A', 'git commit -m m', 'git fetch origin', 'git worktree list',
      'git rev-parse HEAD', 'git stash list', 'git switch -c feat/x', 'git submodule update --init', 'git bisect start',
      'git --exec-path', 'git -c core.autocrlf=false status', 'git push -u origin HEAD:refs/heads/feat/x',
      '$PY -m pytest', 'python script.py',
    ]) test(`leaf allowed: ${c}`, () => expectAllow(c, leaf));
    // Root is unaffected.
    for (const c of ['git p origin HEAD:main', 'git lfs pull', 'git subtree split -P d', 'git --exec-path=/tmp/e status', 'GIT_COMMON_DIR=/tmp/c git status', 'git -c http.proxy=x fetch']) {
      test(`root allowed: ${c}`, () => expectAllow(c, { headIsPushed: () => false }));
    }
  });

  // Round 3 (R3-1, R3-2): allowlisted builtins that forward arguments to git or run a command string, and config keys
  // that name a command, are denied for a subagent; root's force rule sees through for-each-repo.
  describe('git guard: builtins and keys that run commands (leaf)', () => {
    const leaf = { isLeaf: true, protectedBranches: new Set() };
    for (const c of [
      'git -c maintenance.repo=. for-each-repo --config=maintenance.repo push origin HEAD:main',
      'git for-each-repo --config=maintenance.repo status',
      'git config maintenance.repo .',
      'git rebase -x "git push origin HEAD:main" HEAD~1',
      'git rebase --exec="git push origin HEAD:main" HEAD~1',
      'git rebase --exe x HEAD~1',
      'git rebase -ix x HEAD~1',
      'git submodule foreach "git push origin HEAD:main"',
      'git submodule foreach --recursive x',
      'git bisect run git push origin HEAD:main',
      'git filter-branch --tree-filter x HEAD',
      'git difftool -x x',
      'git mergetool',
      'git maintenance start',
      'git hook run pre-commit',
      'git credential fill',
      'git remote-ext origin x',
      'git fetch --upload-pack=x ../r',
      'git pull --upload-pack x ../r main',
      'git ls-remote --upload-p x ../r',
      'git clone -u x ../r d',
      'git clone --upload-pack=x ../r d',
      'git archive --remote=../r --exec=x HEAD',
      'git clone --template=t ../r d',
      'git init --template=t d',
      'git clone -c core.hooksPath=h ../r d',
      'git clone --config=alias.p=push ../r d',
      'git grep -O x pat',
      'git grep --open-files-in-pager=x pat',
      'git -c mergetool.x.cmd=y -c merge.tool=x mergetool',
      'git -c difftool.x.cmd=y diff',
      'git -c core.alternateRefsCommand=x fetch',
      'git -c interactive.diffFilter=x add -p',
      'git -c submodule.a.update=!x submodule update',
      'git -c hook.pre-commit.command=x commit -m m',
      'git -c init.templateDir=t clone ../r d',
      'git config mergetool.x.cmd y',
      'git config submodule.a.update !x',
    ]) test(`leaf denied: ${c}`, () => expectDeny(c, 'leaf-push', leaf));
    for (const c of [
      'git rebase -i HEAD~2', 'git rebase --continue', 'git rebase origin/main', 'git submodule update --init --recursive',
      'git bisect start', 'git bisect good', 'git grep -n pat', 'git clone ../r d', 'git clone --depth 1 ../r d', 'git fetch origin',
      'git pull origin main', 'git init', 'git archive HEAD -o x.zip', 'git ls-remote origin',
    ]) test(`leaf allowed: ${c}`, () => expectAllow(c, leaf));
    for (const c of ['git for-each-repo --config=maintenance.repo push --force origin main', 'git for-each-repo --config maintenance.repo -- push -f origin main']) {
      test(`root denied: ${c}`, () => expectDeny(c, 'force-push'));
    }
    for (const c of ['git rebase -x "make test" HEAD~1', 'git submodule foreach git status', 'git mergetool', 'git clone --template=t ../r d']) {
      test(`root allowed: ${c}`, () => expectAllow(c, { headIsPushed: () => false }));
    }
  });

  // Round 4 (R4-1 to R4-3 and root's decisions): environment that names a command, two-letter abbreviations of
  // exec-type options, help viewer keys and help.autocorrect.
  describe('git guard: environment, abbreviations and help viewers (leaf)', () => {
    const leaf = { isLeaf: true, protectedBranches: new Set() };
    const ps = { ...leaf, shell: 'powershell' };
    for (const c of [
      "GIT_EDITOR='git push origin HEAD:main; true' git commit",
      'EDITOR="git push origin HEAD:main" git commit',
      'VISUAL=x git commit',
      `GIT_SEQUENCE_EDITOR="sed -i '1i exec git push origin HEAD:main'" git rebase -i HEAD~1`,
      'GIT_EXTERNAL_DIFF=x git diff',
      'GIT_ASKPASS=/tmp/x git fetch',
      'GIT_TEMPLATE_DIR=/tmp/t git init x',
      'GIT_PAGER=x git log',
      'HOME=/tmp/h git status',
      'XDG_CONFIG_HOME=/tmp/x git status',
      'FOO=1 git status',
      'env GIT_EDITOR=x git commit',
      'env FOO=1 git status',
      'env -u X FOO=1 git status',
      'sudo FOO=1 git status',
      'FOO=1 git-push origin HEAD:refs/heads/feat/x',
      'export GIT_EDITOR=x; git commit',
      'export EDITOR=x VISUAL=y',
      'export GIT_DIR',
      'declare -x PAGER=x',
      'declare -gx GIT_EDITOR=x',
      'typeset -x SSH_ASKPASS=x',
      'export HOME=/tmp/h; git status',
      'set -a; GIT_EDITOR=x; git commit',
      'set -o allexport',
      'GIT_EDITOR=x',
      'git rebase --ex="git push origin HEAD:main" HEAD~1',
      'git rebase --ex x HEAD~1',
      'git fetch --up=x ../r',
      'git clone --up x ../r d',
      'git ls-remote --re=x ../r',
      'git archive --remote=../r --ex=x HEAD',
      'git grep --op=x pat',
      'git -c man.viewer=x -c man.x.cmd="git push origin HEAD:main" help -m status',
      'git -c web.browser=x -c browser.x.cmd=y help -w status',
      'git -c browser.x.path=/tmp/x help -w status',
      'git -c help.browser=x help status',
      'git -c help.format=web help status',
      'git config man.x.cmd y',
      'git config browser.x.cmd y',
      'git config web.browser x',
      'git help -m status',
      'git help -w status',
      'git help -i status',
      'git help --web status',
      'git help --ma status',
    ]) test(`leaf denied: ${c}`, () => expectDeny(c, 'leaf-push', leaf));
    for (const c of ["$env:GIT_EDITOR='x'; git commit", '$env:EDITOR = "x"', 'Set-Item env:GIT_SEQUENCE_EDITOR x', 'Set-Item -Path env:VISUAL -Value x']) {
      test(`leaf denied (PowerShell): ${c}`, () => expectDeny(c, 'leaf-push', ps));
    }
    for (const c of ['CI=1 npm test', 'FOO=1 node x.js', 'export PATH=/x:$PATH', 'export FOO=1; git status', 'declare -a arr', 'set -e', 'set -euo pipefail', 'env -i git status', 'git help status', 'git help -a', 'git help git']) {
      test(`leaf allowed: ${c}`, () => expectAllow(c, leaf));
    }
    for (const c of ['$env:FOO = 1; git status', '$env:PATH += ";C:\\x"']) test(`leaf allowed (PowerShell): ${c}`, () => expectAllow(c, ps));
    // help.autocorrect is denied for everyone; root keeps its environment and help forms.
    for (const c of ['git -c help.autocorrect=1 psuh -f origin main', 'git -c help.autoCorrect=immediate status']) {
      test(`root denied: ${c}`, () => expectDeny(c, 'analysis-limit'));
      test(`leaf denied: ${c}`, () => expectDeny(c, null, leaf));
    }
    for (const c of ['GIT_EDITOR=true git rebase --continue', 'export GIT_EDITOR=x; git commit', 'git help -w status', 'git -c man.viewer=x help -m status', 'FOO=1 git status']) {
      test(`root allowed: ${c}`, () => expectAllow(c, { headIsPushed: () => false }));
    }
  });

  // Round 5 (R5-1 to R5-4): a sensitive name is denied wherever a subagent assigns it, in every spelling.
  describe('git guard: sensitive variables assigned anywhere (leaf)', () => {
    const leaf = { isLeaf: true, protectedBranches: new Set() };
    const ps = { ...leaf, shell: 'powershell' };
    for (const c of [
      "EDITOR=x bash -c 'git commit'",
      'EDITOR=x sh -c "git commit"',
      "VISUAL=x eval 'git commit'",
      String.raw`EDITOR=x find . -exec git commit \;`,
      "EDITOR=x bash <<'EOF'\ngit commit\nEOF",
      'PAGER=x bash -c "git log"',
      'SSH_ASKPASS=x bash -c "git fetch"',
      'GIT_TRACE=1 bash -c "git status"',
      'sudo EDITOR=x bash -c "git commit"',
      'env VISUAL=x bash -c "git commit"',
      'EDITOR=x npm test',
      String.raw`export E\DITOR=x; git commit`,
      String.raw`export GIT_E\DITOR=x; git commit`,
      'export "EDITOR"=x; git commit',
      "export 'GIT_EDITOR'=x; git commit",
      'f(){ local -x GIT_EDITOR=x; git commit; }; f',
      'local -x EDITOR=x',
      'local -rx VISUAL=x',
    ]) test(`leaf denied: ${c}`, () => expectDeny(c, 'leaf-push', leaf));
    for (const c of [
      "${env:GIT_EDITOR}='x'",
      String.raw`Set-Item Env:\GIT_EDITOR x`,
      'Set-Content env:/GIT_EDITOR x',
      'New-Item -Path env: -Name GIT_EDITOR -Value x',
      String.raw`New-Item -Path Env:\ -Name editor -Value x`,
      'ni env:/ -Name VISUAL -Value x',
      '$ENV:git_editor = "x"',
      '${ENV:Pager} = "x"',
    ]) test(`leaf denied (PowerShell): ${c}`, () => expectDeny(c, 'leaf-push', ps));
    for (const c of ['FOO=bar npm test', 'CI=1 bash -c "npm test"', 'local x=1', 'local -r y=2', 'export FOO=1']) test(`leaf allowed: ${c}`, () => expectAllow(c, leaf));
    for (const c of ["$env:FOO='x'", 'New-Item -Path env: -Name FOO -Value x', '${env:FOO} = 1']) test(`leaf allowed (PowerShell): ${c}`, () => expectAllow(c, ps));
    for (const c of ["EDITOR=x bash -c 'git commit'", 'export EDITOR=x; git commit']) test(`root allowed: ${c}`, () => expectAllow(c, { headIsPushed: () => false }));
  });

  // Round 6 (R6-1, R6-2): $env: variables are denied only as assignment targets; provider paths and changing location
  // into env: are denied.
  describe('git guard: PowerShell environment reads and writes (leaf)', () => {
    const ps = { isLeaf: true, protectedBranches: new Set(), shell: 'powershell' };
    for (const c of ['$env:HOME', 'Write-Output $env:EDITOR', 'Join-Path $env:HOME x', 'if ($env:GIT_DIR) { echo y }', '$x = $env:EDITOR', 'Write-Output ${env:PAGER}', 'Set-Location C:/x', 'cd ..']) {
      test(`leaf allowed (PowerShell): ${c}`, () => expectAllow(c, ps));
    }
    for (const c of [
      "$env:GIT_EDITOR='x'",
      "${env:EDITOR} = 'x'",
      '$env:PAGER += "x"',
      "$a = $env:GIT_EDITOR = 'x'",
      String.raw`Set-Item -Path Microsoft.PowerShell.Core\Environment::GIT_EDITOR -Value x; git commit`,
      'Set-Item Environment::EDITOR x',
      'Set-Location env:; Set-Item GIT_EDITOR x; git commit',
      'Push-Location env:; New-Item -Name EDITOR -Value x; Pop-Location; git commit',
      'cd Env:\\',
      'sl -Path:env:',
      'pushd Environment::',
    ]) test(`leaf denied (PowerShell): ${c}`, () => expectDeny(c, 'leaf-push', ps));
    // Round 7: every assignment operator, separate from the variable or glued to it.
    for (const c of [
      "$env:GIT_EDITOR ='x'",
      "$env:GIT_EDITOR ??= 'x'",
      "$env:EDITOR??='x'",
      '$env:PAGER %= 2',
      '$env:PAGER%=2',
      '$env:VISUAL -= "x"',
      '$env:VISUAL*=2',
      '$env:GIT_DIR /= 2',
      "${env:EDITOR}??='x'",
      "${env:EDITOR} ='x'",
    ]) test(`leaf denied (PowerShell): ${c}`, () => expectDeny(c, 'leaf-push', ps));
    for (const c of ["$env:PATH -split ';'", "$env:EDITOR -eq 'y'", "if ($env:GIT_DIR -ne 'x') { echo y }", '$env:HOME', 'Write-Output $env:EDITOR']) {
      test(`leaf allowed (PowerShell): ${c}`, () => expectAllow(c, ps));
    }
  });

  describe('git guard: escaped, expanded and aliased words (root)', () => {
    // Root's force and hook rules read escapes the way bash does.
    for (const [c, rule] of [
      [String.raw`git push origin \+main`, 'force-push'],
      [String.raw`git push --for\ce-with-lease=main origin main`, 'force-push'],
      [String.raw`git push \-f origin main`, 'force-push'],
      [String.raw`git send-pack origin \+main`, 'force-push'],
      [String.raw`gi\t push --force`, 'force-push'],
      [String.raw`git -c core.hooks\path=x commit -m m`, 'hooks-path'],
      [String.raw`git \-c core.hooksPath=x commit -m m`, 'hooks-path'],
      ['git -c alias.f="push --force" f', 'analysis-limit'],
      ['git -c alias.f=push F origin main', 'analysis-limit'],
      ['git --config-env=alias.f=X f', 'analysis-limit'],
      ['git $S --force', 'analysis-limit'],
      ['git {push,} --force', 'analysis-limit'],
    ]) test(`root denied: ${c}`, () => expectDeny(c, rule));
    // Root stays allowed where it was: the leaf-only rules do not apply.
    for (const c of [
      String.raw`git config re\mote.origin.pushurl https://x.invalid/r`,
      String.raw`git subtree p\ush -P d origin main`,
      'git -c alias.st=status status',
      'git -c core.sshCommand=x fetch',
      'git config user.name "$NAME"',
      'git $S status',
      'git -C $D status',
      'git push origin "$BRANCH"',
      'git push origin HEAD:main',
    ]) test(`root allowed: ${c}`, () => expectAllow(c, { headIsPushed: () => false }));
  });

  describe('git guard: publish and infrastructure are denied for a leaf', () => {
    test('a leaf tag push is denied by leaf-push', () => expectDeny('git push --tags', 'leaf-push', { isLeaf: true }));
  });

  describe('git-guard.mjs hook process', () => {
    const run = (command, extra = {}, tool = 'Bash') =>
      runHookScript('git-guard', { hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { command }, session_id: 's1', cwd: tmp, ...extra });

    test('publish and infrastructure: root is not prompted, a leaf is denied', () => {
      for (const [c, rule] of [['npm publish', 'publish'], ['gh release create v1', 'publish'], ['terraform apply', 'infra-apply'], ['kubectl delete pod a', 'infra-apply']]) {
        const root = run(c);
        assert.equal(root.status, 0, c);
        assert.equal(root.stdout, '', c);
        const leaf = run(c, { agent_id: 'a1', agent_type: 'doctrine:implementer' });
        assert.equal(decisionOf(leaf), 'deny', c);
        assert.match(reasonOf(leaf), new RegExp(`^DOCTRINE-DENY:${rule}: `), c);
      }
    });

    test('deny output shape and reason prefix', () => {
      const r = run('git push --force');
      assert.equal(r.status, 0);
      assert.equal(r.json.hookSpecificOutput.hookEventName, 'PreToolUse');
      assert.equal(decisionOf(r), 'deny');
      assert.match(reasonOf(r), /^DOCTRINE-DENY:force-push: /);
    });
    test('ask-level rules never prompt root (an unattended session must not halt)', () => {
      for (const c of ['git push origin :topic', 'git push origin --delete topic']) {
        const r = run(c);
        assert.equal(r.status, 0, c);
        assert.equal(r.stdout, '', c);
      }
    });
    test('leaf deletion is a deny, not an ask', () => {
      const r = run('git push origin :topic', { agent_id: 'a1', agent_type: 'general-purpose' });
      assert.equal(decisionOf(r), 'deny');
      assert.match(reasonOf(r), /^DOCTRINE-DENY:leaf-push: /);
    });
    test('allow produces no output', () => {
      const r = run('git status');
      assert.equal(r.status, 0);
      assert.equal(r.stdout, '');
    });
    test('PowerShell tool', () => {
      const r = run('git push -f', {}, 'PowerShell');
      assert.equal(decisionOf(r), 'deny');
    });
    test('root plain push is allowed, leaf plain push is denied', () => {
      assert.equal(run('git push').stdout, '');
      assert.equal(decisionOf(run('git push', { agent_id: 'a1' })), 'deny');
    });
    test('a leaf feature-branch push and draft PR pass the hook, main and merge do not', () => {
      const leaf = { agent_id: 'a1', agent_type: 'doctrine:implementer' };
      assert.equal(run('git push -u origin HEAD:refs/heads/feat/x', leaf).stdout, '');
      assert.equal(run('gh pr create --draft --title t', leaf).stdout, '');
      assert.match(reasonOf(run('git push origin HEAD:refs/heads/main', leaf)), /^DOCTRINE-DENY:leaf-push: /);
      assert.match(reasonOf(run('gh pr merge 3', leaf)), /^DOCTRINE-DENY:leaf-pr: /);
      assert.match(reasonOf(run('gh pr ready 3', leaf)), /^DOCTRINE-DENY:leaf-pr: /);
    });
    test('other tools and bad shapes are ignored', () => {
      assert.equal(run('git push -f', {}, 'Read').stdout, '');
      assert.equal(runHookScript('git-guard', { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: {} }).stdout, '');
      assert.equal(runHookScript('git-guard', { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 42 } }).stdout, '');
      assert.equal(runHookScript('git-guard', { hook_event_name: 'PreToolUse', tool_name: 'Bash' }).stdout, '');
    });
    test('rewrite of a pushed HEAD uses the hook cwd', () => {
      assert.equal(decisionOf(run('git commit --amend', { cwd: pushedRepo })), 'deny');
      assert.equal(run('git commit --amend', { cwd: localRepo }).stdout, '');
    });
  });

  describe('git-guard.mjs intake gate for root', () => {
    let data;
    before(() => {
      data = path.join(tmp, 'plugin-data');
    });
    const run = (command, extra = {}, env = {}) =>
      runHookScript('git-guard', { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, session_id: 's1', cwd: tmp, ...extra }, { CLAUDE_PLUGIN_DATA: data, ...env });
    const intake = () => {
      fs.mkdirSync(path.join(data, 'state', 's1'), { recursive: true });
      fs.writeFileSync(path.join(data, 'state', 's1', 'intake-done'), 'x');
    };
    const reset = () => fs.rmSync(path.join(data, 'state'), { recursive: true, force: true });

    test('git commit and git push are denied before intake, naming the file', () => {
      reset();
      for (const c of ['git commit -m x', 'git push', 'git push -u origin topic', 'cd x && git commit -am y', 'git -C . commit -m x']) {
        const r = run(c);
        assert.equal(decisionOf(r), 'deny', c);
        assert.match(reasonOf(r), /^DOCTRINE-DENY:intake: /, c);
        assert.match(reasonOf(r), /workflows\/root-delegation\.md/);
      }
    });
    test('allowed after intake', () => {
      reset();
      intake();
      assert.equal(run('git commit -m x').stdout, '');
      assert.equal(run('git push').stdout, '');
    });
    test('other Bash and other git commands are not gated', () => {
      reset();
      for (const c of ['git status', 'git log -n 3', 'git add x', 'npm test', 'echo git commit', 'ls']) assert.equal(run(c).stdout, '', c);
    });
    test('a subagent commit is not gated by intake', () => {
      reset();
      assert.equal(run('git commit -m x', { agent_id: 'a1' }).stdout, '');
    });
    test('specific rules still win, and missing data dir or session id fail open', () => {
      reset();
      assert.match(reasonOf(run('git push --force')), /^DOCTRINE-DENY:force-push/);
      assert.equal(run('git commit -m x', {}, { CLAUDE_PLUGIN_DATA: '' }).stdout, '');
      assert.equal(run('git commit -m x', { session_id: '' }).stdout, '');
    });
  });

});
