// Dynamic values the git guard lets through for a subagent, and the look-alikes it must keep refusing:
//  1. Bash: a double-quoted -C / --git-dir / --work-tree value before a literal subcommand that only reads.
//  2. PowerShell: expressions (member access, casts, static .NET calls) that are not command names.
// Every refused case here was refused before those permissions existed.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateGitCommand } from '../../scripts/hooks/lib/git-rules.mjs';

const leaf = {
  isLeaf: true, cwd: '/w', protectedBranches: new Set(['main']),
  headIsPushed: () => true, headIsAncestorOf: () => false, refIsTag: () => false,
};
const ruleOf = (command, shell) => evaluateGitCommand(command, { ...leaf, shell })?.rule ?? null;
const allowed = (shell, cases) => { for (const c of cases) test(`allowed: ${c}`, () => assert.equal(ruleOf(c, shell), null)); };
const refused = (shell, cases) => {
  for (const c of cases) test(`refused: ${c}`, () => assert.match(String(ruleOf(c, shell)), /^(leaf-push|analysis-limit|force-push|leaf-pr)$/));
};

describe('git guard: a quoted dynamic path before a read-only git command', () => {
  allowed('bash', [
    'R="/w/repo"; git -C "$R" worktree list',
    'for d in */; do git -C "$d" remote get-url origin; done',
    'for d in */; do git -C "${d%/}" log --oneline -3; done',
    'git -C "$T" ls-tree -r HEAD',
    'git -C "/w/$NAME/sub" status --short',
    'git -C "$ROOT"/sub diff --stat',
    'git --git-dir="$DB" cat-file -t HEAD',
    'git --git-dir "$DB" --work-tree "$W" --no-pager show HEAD',
    'git -C "$(dirname /w/a/b)" rev-parse HEAD',
    'echo "at $(git -C "$R" rev-parse HEAD)"',
    'if git -C "$R" diff --quiet; then echo clean; fi',
    'timeout 20 git -C "$R" grep -n word',
    'show() { git -C "$1" log -1; }; show /w/a',
    'git -C "$R" -c color.ui=never log -1',
    'git -C "$R" branch --list "topic/*"',
    'git -C "$R" branch -a --contains HEAD',
    'git -C "$R" branch --show-current',
    'git -C "$R" tag --sort=-creatordate',
    'git -C "$R" remote -v',
    'git -C "$R" config --get user.name',
    'git -C "$R" symbolic-ref -q --short HEAD',
    'git -C "$R" reflog --date=iso',
  ]);

  describe('the value may become several words', () => {
    refused('bash', [
      'git -C $R log', 'git -C ${R} log', 'git -C "$@" log', 'git -C "${a[@]}" log', 'git -C "${!p@}" log',
      'git -C "$R"$S log', 'git -C $S"$R" log', 'git -C "$R"{a,b} log', 'git -C "$R"/* log', 'git -C "$R"/? log',
      'git -C {a,"$R"} log', 'git -C $(cat dir) log', 'git -C `cat dir` log', 'git -C "`cat dir`" log',
      'git --git-dir=$D log', 'git -C "${x:=$S}" log', 'git -C "a\\"$R" log',
    ]);
    // zsh, the shell of many macOS hosts, reads a subscript after an unbraced name: one argument per element.
    refused('bash', [
      'git -C "$a[@]" log', 'git -C "$a[(@)1,2]" log', 'git -C "/w/$a[@]" log', 'git -C "$1[@]" log', 'git -C "${a}[@]" log',
      'git --git-dir "$a[@]" log', 'git --git-dir="$a[@]" log', 'git --work-tree="$a[@]" log',
    ]);
  });
  describe('the subcommand is dynamic, unknown or does not only read', () => {
    refused('bash', [
      'git -C "$R" $S', 'git -C "$R" "$S"', 'git -C "$R" "$S" origin HEAD:main', 'git -C "$R" pu$X origin HEAD:main',
      'git -C "$R" lo?', 'git -C "$R" push origin HEAD:main', 'git -C "$R" push origin HEAD:refs/heads/topic',
      'git -C "$R" push --force', 'git -C "$R" commit -m m', 'git -C "$R" fetch origin', 'git -C "$R" st',
      'git -C "$R" Log', 'git -C "$R" worktree add x', 'git -C "$R" branch -D topic', 'git -C "$R" branch -a "$X"',
      'git -C "$R" branch topic', 'git -C "$R" branch --list -D topic', 'git -C "$R" tag v9', 'git -C "$R" tag -d v9',
      'git -C "$R" remote set-url origin x', 'git -C "$R" remote "$V" origin x', 'git -C "$R" remote -v add o x',
      'git -C "$R" stash drop', 'git -C "$R" reflog expire --all', 'git -C "$R" reflog -n $X',
      'git -C "$R" symbolic-ref HEAD refs/heads/x', 'git -C "$R" config alias.log push', 'git -C "$R" log --output=f',
      'git -C "$R" diff --outp f', 'git -C "$R" show --ext-diff', 'git -C "$R" grep -Oless x',
    ]);
  });
  describe('other words change what git runs', () => {
    refused('bash', [
      'git -c alias.log=push -C "$R" log', 'git -C "$R" -c "alias.log=!sh" log', 'git -C "$R" -c "$K" log',
      'git -C "$R" -c $K log', 'git -C "$R" --config-env=alias.log=X log', 'git -C "$R" -c core.fsmonitor=x status',
      'git -C "$R" -c core.pager=x log', 'git -C "$R" --exec-path="$E" log', 'git -C "$R" --exec-path=/x log',
      'git -C "$R" "$O" log', 'git -c -C "$R" log', 'git -C -C "$R" log', 'git --attr-source -C "$R" log',
      'git --namespace -C "$R" log', 'git --unknown -C "$R" log', 'git -C"$R" log', 'GIT_DIR=x git -C "$R" log',
      'GIT_SSH_COMMAND="$X" git -C "$R" log', 'X=1 git -C "$R" log', 'export GIT_CONFIG_COUNT=1; git -C "$R" log',
      'env GIT_PAGER=x git -C "$R" log', 'GIT_DIR="$D"; git -C "$R" log',
    ]);
  });
  describe('another reader expands or splits the text again', () => {
    refused('bash', [
      'eval git -C "$R" log', 'eval "git -C \\"$R\\" log"', 'bash -c "git -C \\"$R\\" log"', 'wsl git -C "$R" log',
      'wsl -- git -C "$R" log', 'env git -C "$R" log', 'xargs git -C "$R" log', 'xargs -I{} git -C "{}" {}',
      'watch git -C "$R" log', 'sudo -s git -C "$R" log', '$SUDO git -C "$R" log', 'find . -exec git -C "$R" log \\;',
      'bash <<EOF\ngit -C "$R" log\nEOF', 'powershell -c "git -C \\"$R\\" log"',
    ]);
  });
  describe('a script that may create a nameref, whose quoted expansion is one argument per array element', () => {
    const push = 'a=(/r push --force origin HEAD:main); ';
    refused('bash', [
      ...[
        "declare -n r='a[@]'", "typeset -n r='a[@]'", "declare -gn r='a[@]'", "declare -xn r='a[@]'", "declare -g -n r='a[@]'",
        "declare \"-n\" r='a[@]'", "declare -\"n\" r='a[@]'", "de\"\"clare -n r='a[@]'", "dec\\lare \\-n r='a[@]'", "$'\\x64eclare' -n r='a[@]'",
        "declare $O r='a[@]'", "declare \"$O\" r='a[@]'", "declare -\"$O\" r='a[@]'", "declare -g $O r='a[@]'", "declare {-n,r='a[@]'}",
        "builtin declare -n r='a[@]'", "command declare -n r='a[@]'", "X=1 declare -n r='a[@]'", ">f declare -n r='a[@]'",
        "nameref r='a[@]'", "readonly -n r='a[@]'", "export -n r='a[@]'", "$D -n r='a[@]'", "\"$D\" -n r='a[@]'", "\"${D%/}\" -n r='a[@]'",
        "${D}are -n r='a[@]'", "$D/x", "$(cat d) r='a[@]'", '`cat d`', "{declare,-n,r='a[@]'}", "command -p $D r='a[@]'", "builtin -- $D r='a[@]'",
        "X=1 $D r='a[@]'", "if $D r='a[@]'; then :; fi", "! $D r='a[@]'", "for i do $D r='a[@]'; done", "[[ x ]] && $D r='a[@]'",
        "function f { $D r='a[@]'; }; f", "f() { \"$@\"; }; f declare -gn r='a[@]'",
        "eval \"$D r='a[@]'\"", 'source ./f', '. ./f', 'builtin . ./f', "trap \"$D\" DEBUG", "shopt -s expand_aliases; alias d=\"$D\"", 'mapfile -C "$D" x',
      ].map((c) => `${push}${c}; git -C "$r" log`),
      // Carriers that run their arguments in this shell, or give a harmless name another meaning.
      ...[
        "jobs -x d$x -n 'r=a[@]'", "jobs -lx d$x -n 'r=a[@]'", "jobs $O d$x -n 'r=a[@]'", "builtin jobs -x d$x -n 'r=a[@]'", 'fc -s',
        "shopt -s extglob\n+(declare) -n r='a[@]'", "shopt -s extglob\nd@(eclare) -n r='a[@]'", "shopt -s extglob\n!(x) -n r='a[@]'",
        "shopt -s $O\n!(declare) -n r='a[@]'", "+(declare) -n r='a[@]'", "declare @(-n) r='a[@]'",
        "shopt -s expand_aliases\nq r='a[@]'", "BASH_ALIASES[q]=\"$D\"\nq r='a[@]'", "printf -v \"$N\" '%s' \"$D\"\nq r='a[@]'",
        "printf -v\"$N\" '%s' \"$D\"\nq r='a[@]'", "read \"$N\" <<< \"$D\"\nq r='a[@]'", ": \"${!N:=$D}\"\nq r='a[@]'",
        ": ${ d$x -gn r='a[@]'; }", ": ${| d$x -gn r='a[@]'; }", ": \"${ d$x -gn r='a[@]'; }\"", ": \"${x:-${ d$x -gn r='a[@]'; }}\"",
      ].map((c) => `${push}${c}; git -C "$r" log`),
      `${push}coproc N { d$x -n r='a[@]'; git -C "$r" log; }`, `${push}coproc { d$x -n r='a[@]'; git -C "$r" log; }`,
      `${push}coproc N if d$x -n r='a[@]'; then git -C "$r" log; fi`,
      `${push}declare -n r='a[@]'; git --git-dir "$r" log`, `${push}declare -n r='a[@]'; git --git-dir="$r" log`,
      `${push}declare -n r='a[@]'; git --work-tree "$r" status`, `${push}declare -n r='a[@]'; git --work-tree="$r" status`,
      `${push}declare -n r='a[@]'; git -C "/w/$r" log`, `${push}declare -n r='a[@]'; git -C "\${r}" log`,
      'f() { local -n p=$1; git -C "$p" status; }; a=(/r push origin HEAD:main); f \'a[@]\'',
      'f() { git -C "$r" log; }; a=(/r push); declare -n r=\'a[@]\'; f',
    ]);
    allowed('bash', [
      'f() { local d=$1; git -C "$d" status; }; f /w', 'declare -r R=/w; git -C "$R" log', 'declare -a list=(a b); git -C "$R" log',
      'local -r d="$1"; git -C "$d" log', 'export LANG=C; git -C "$R" log', 'grep -n declare src/x; git -C "$R" log',
      '"$ROOT/bin/tool" -n x; git -C "$R" log', 'for d in "$A" "$B"; do git -C "$d" log; done', '[ -n "$R" ] && git -C "$R" log',
      'shopt -s nullglob; for d in */; do git -C "$d" log; done', 'gh run view 1 --json jobs; git -C "$R" log', 'jobs -l; git -C "$R" log',
      'while read -r d; do git -C "$d" log -1; done < list', 'printf -v n %s x; git -C "$R" log', 'if ! (cd /w); then git -C "$R" log; fi',
      'if [[ -n $R ]]; then git -C "$R" log; fi', 'bash -c "declare -n r=x"; git -C "$R" log',
    ]);
    test('a long script is checked for namerefs quickly', () => {
      for (const c of ['for do '.repeat(60000), `x ${'declare -a '.repeat(40000)}`, `"${'$('.repeat(200)}/"`, `echo x${'{'.repeat(200000)}`]) {
        const start = Date.now();
        ruleOf(`git -C "$R" log\n${c}`, 'bash');
        assert.ok(Date.now() - start < 2000, c.slice(0, 20));
      }
    });
    test('PowerShell run from Bash keeps its own permission beside a nameref', () => {
      assert.equal(ruleOf("declare -n r=x; powershell -c '[Math]::Abs(1)'", 'bash'), null);
    });
  });
  test('reassigning the variable before its use cannot add a word', () => {
    assert.equal(ruleOf('R=/w; R="x push origin HEAD:main"; git -C "$R" log', 'bash'), null);
    assert.equal(ruleOf('R=/w; R="x push origin HEAD:main"; git -C $R log', 'bash'), 'leaf-push');
  });
  test('PowerShell keeps refusing: it can splat an array, and embedded quotes can split the argument', () => {
    for (const c of ['git -C $d log', 'git -C "$d" log', 'git -C "$($d)" log', 'git @a log']) assert.equal(ruleOf(c, 'powershell'), 'leaf-push', c);
  });
  test('a long value that does not match is decided quickly', () => {
    const c = `git -C "${'$aaaaaaaaaaaa'.repeat(400)}\\x" log`;
    const start = Date.now();
    assert.equal(ruleOf(c, 'bash'), 'leaf-push');
    assert.ok(Date.now() - start < 1000);
  });
  test('the refusal names the form that passes', () => {
    assert.match(evaluateGitCommand('git -C $R log', { ...leaf, shell: 'bash' }).message, /git -C "\$DIR" log/);
  });
  test('root is not affected', () => {
    assert.equal(evaluateGitCommand('git -C $R log', { ...leaf, isLeaf: false, shell: 'bash' }), null);
  });
});

describe('git guard: carriers that run their words in the current shell', () => {
  const force = 'git push --force origin HEAD:main';
  const carried = [
    `coproc ${force}`, `coproc { ${force}; }`, `coproc N { ${force}; }`, `coproc N ( ${force} )`, `coproc N while ${force}; do :; done`,
    `coproc N if ${force}; then :; fi`, `jobs -x ${force}`, `jobs -lx ${force}`, `jobs $O ${force}`, `builtin jobs -x ${force}`, `echo \${ ${force}; }`,
    `echo "\${ ${force}; }"`, `echo \${| ${force}; }`, `echo "\${x:-\${ ${force}; }}"`, `echo \${ if a; then b; fi }; ${force}`,
    `echo "\${ { a; }; }"; ${force}`, `cat <<EOF\n\${ ${force}; }\nEOF`,
    `set -- a; for x do ${force}; done`, `set -- a; coproc N for x do ${force}; done`, `select x do ${force}; done`,
    `for ((i=0;i<1;i++)) do ${force}; done`, `for ((i=0;i<1;i++)) { ${force}; }`, `for in do ${force}; done`,
    `trap '${force}' EXIT`, `trap -- '${force}' EXIT`, `trap -- '-x; ${force}' EXIT`, `trap $O '${force}' EXIT`,
  ];
  for (const c of carried) {
    test(`refused for root and subagent: ${c}`, () => {
      assert.equal(ruleOf(c, 'bash'), 'force-push');
      assert.equal(evaluateGitCommand(c, { ...leaf, isLeaf: false, shell: 'bash' })?.level, 'deny');
    });
  }
  refused('bash', [
    'coproc N { gi$x pu$y; }', 'jobs -x gi$x pu$y', 'jobs -x $G push', "history -s 'git push --force'; fc -s", 'fc -s', 'fc -e - git', 'fc', 'builtin fc -s',
    "history -s 'git push'", 'history $O x', 'set -H', 'set -o history -o histexpand', 'echo "${ gi$x pu$y; }"', 'echo "${ if { a; }; then gi$x pu$y; fi }"',
    'shopt -s extglob\n+(git) push --force', 'shopt -s extglob\ngi@(t) push --force', '+(git) push --force', 'nohup +(git) push --force',
    'shopt -s extglob\n!(x) push --force', 'shopt -s extglob\ng!(x) push --force', 'shopt -s extglob\nif !(x) push; then :; fi',
  ]);
  allowed('bash', [
    'coproc N { sleep 1; }', 'coproc cat', 'jobs', 'jobs -l', 'fc -l', 'history 20', 'history -c', 'set -euo pipefail; ls',
    'shopt -s extglob; ls !(x)', 'if ! (cd /w); then echo no; fi', '[[ $x == +(a|b) ]]', 'fc.exe a.txt b.txt', 'echo a+ b@', 'P=$!', "@'\ntext\n'@ | cat",
    'if [[ $l =~ ^[a-z]+(x) ]]; then git -C "$R" log; fi',
  ]);
  test('PowerShell fc is Format-Custom', () => assert.equal(ruleOf('$x | fc', 'powershell'), null));
});

describe('git guard: extended globs, and case patterns that only look like them', () => {
  refused('bash', [
    "bash -O extglob -c '!(x) push --force origin main'", 'shopt -s $E\n!(x) push --force', 'shopt -s extglo\\b\n!(x) push --force',
    'nohup !(x) push --force', 'find . -exec !(x) push --force \\;', 'for x do !(x) push --force; done', 'for x do @(git) push --force; done',
    'case x in a) +(git) push --force;; esac', 'case x in (a) +(git) push --force;; esac', 'case x in @(a|b)) +(git) push --force;; esac',
    'case x in a) :;; b) @(git) push --force;; esac', 'case x in a) ;& @(b)) :;;& +(c)) +(git) push --force;; esac',
    'case x in a) ;; esac; +(git) push --force', 'case x in esac; +(git) push --force', 'case x in a) { :; } esac\n+(git) push --force',
    'case x in a) case y in b) :;; esac;; c) :;; esac\n+(git) push --force', 'case x in ((a)|b)) +(git) push --force;; esac',
    'case x in *) g?t push;; esac', 'case x in +(a)) $x -n r; git -C "$R" log;; esac',
  ]);
  // Bash runs a program named case or if here, so the next line is a command and not a pattern.
  refused('bash', ['>f case x in\n+(git) push --force', '"if" case x in\n+(git) push --force', 'echo case x in\n+(git) push --force', 'a | time case x in\n+(git) push --force']);
  allowed('bash', [
    'shopt -s extglob\ncase $1 in a) echo a;; +([0-9])) echo n;; esac',
    'shopt -s extglob\ncase $1 in\n  +([0-9])) echo n;;\n  @(a|b)) echo l;;\n  (!(c)) echo o;;\n  +([a-z])-@(x|y)*|z) echo m;;\nesac',
    'case $1 in a) echo a;; *.txt|[0-9]*) echo t;; *) echo n;; esac', 'if case $1 in +(a)) true;; esac; then echo a; fi',
    'case $1 in a) :;; *) git -C "$R" log;; esac', 'shopt -s extglob; if ! (cd /w); then echo; fi', 'find . -name !(x)',
    'for x do git status; done', 'for x do git -C "$R" log; done', 'for x in do git push --force; do echo "$x"; done',
    "trap 'rm -rf \"$t\"' EXIT", 'trap "rm -f $t; exit 1" {INT,TERM}', 'trap - EXIT; ls', "trap '' INT", 'trap -p', "trap 'git status' EXIT",
  ]);
  test('a long run of braces as a command name is decided quickly', () => {
    for (const c of ['{'.repeat(200000), '{a,'.repeat(60000), '{}'.repeat(100000)]) {
      const start = Date.now();
      assert.equal(ruleOf(`git push --force origin HEAD:main\n${c}`, 'bash'), 'force-push');
      assert.ok(Date.now() - start < 2000, c.slice(0, 10));
    }
  });
});

describe('git guard: PowerShell expressions are not command names', () => {
  allowed('powershell', [
    'Get-Content a.txt | ForEach-Object { $_.Line.Substring(0,[Math]::Min(150,$_.Line.Length)) }',
    "Get-Process | Select-Object @{n='x';e={[math]::Round($_.WS/1MB)}}, Name",
    'Get-Process | Sort-Object @{e={$_.Modules[0].Size}}',
    "[Environment]::GetEnvironmentVariable('TEMP','User')",
    "$s=[IO.File]::ReadAllText('a.txt'); $s.Length",
    "[System.IO.File]::WriteAllText('a.txt', 'text')",
    "Get-Process | ? { $_.Name -match 'x' } | % { $_.Id }",
    'Get-Process | ?{$_.Id -gt 5}',
    '$a |  %  { $_[0] }',
    '$p=[System.Diagnostics.Process]::GetCurrentProcess(); $p.Id',
    '$r = @(1,2); $r[0]; $r[1..1]',
    "(Select-String -Path a -Pattern 'x').Matches[0].Groups[1].Value",
    "[int]('5')",
    '[pscustomobject]@{ a = 1 }',
    "'{0} [{1}]' -f $a, $b",
    '$h[0]; & git status; Start-Sleep 1',
  ]);
  test('allowed through powershell -c when Bash expands nothing in the script', () => {
    assert.equal(ruleOf(`powershell -NoProfile -c "[Environment]::GetEnvironmentVariable('TEMP')"`, 'bash'), null);
    assert.equal(ruleOf("powershell -c 'Get-Process | ? { $_.Id -gt 5 } | % { $_.Name.Substring(0,[Math]::Min(5,$_.Name.Length)) }'", 'bash'), null);
    assert.equal(ruleOf('powershell -c "[Math]::Abs(\\$x[0])"', 'bash'), null);
  });

  describe('a call through a value, or a member that starts a program or runs text', () => {
    refused('powershell', [
      '& $x push origin HEAD:main', '. $x push origin HEAD:main', '& $x[0] log', '& ("git","x")[0] $s',
      "& ([Environment]::GetEnvironmentVariable('X')) origin main", ". ([IO.File]::ReadAllText('x'))",
      '[Math]::Abs(1); & "$x" a', '[Math]::Abs(1); & <# c #> $x a', '[Math]::Abs(1); &\n$x a',
      'Invoke-Expression "git push --force"', "iex ([IO.File]::ReadAllText('x'))", "[IO.File]::ReadAllText('x') | iex",
      'Start-Process $x[0]; $x[0]', '[Math]::Abs(1); saps $x', '[Math]::Abs(1); start $x',
      "[Diagnostics.Process]::Start('git','push')", '[System.Diagnostics.Process]::Start($i)',
      "[Diagnostics.Process]::$m('git')", "[Diagnostics.Process]::GetCurrentProcess()::Start('git','push')",
      "[Diagnostics.Process]::GetCurrentProcess()::$m('git','push')", "$t=[Diagnostics.Process]; $t[0]::$m('git')",
      "$p=[Diagnostics.Process]::GetCurrentProcess(); $p.StartInfo.FileName='git'; $p.Start()", '[Diagnostics.Process]::new()',
      '[Diagnostics.Process]::GetProcesses() | % Start', "[Math]::Abs(1); $o | % $m 'git'", '[Math]::Abs(1); $o | foreach ($m)',
      "[Math].Assembly.GetType('System.Diagnostics.Process')", '[Math]::Abs(1).GetType().Assembly', "[Math]::Abs(1).$m('git')",
      '[Math]::Abs(1)."Get$t"()', "[Math]::Abs(1).('Get'+'Type')()", '[Math]::Abs(1).Get`Type()', '[Math]::Abs(1).\u201cGet$t\u201d()',
      "[scriptblock]::Create('git push').Invoke()", '[powershell]::Create().AddScript($s).Invoke()',
      "([wmiclass]'Win32_Process').Create('git push')", '$r[0]; Invoke-CimMethod -ClassName Win32_Process -MethodName Create',
      '$a[0]; (New-Object -ComObject WScript.Shell).Run($c)',
      '[Management.Automation.Language.Parser]::ParseInput($s,[ref]$null,[ref]$null).GetScriptBlock() | % { $_ }',
      '$ExecutionContext.InvokeCommand.InvokeScript($s[0]); $s[0]', "[Reflection.Assembly]::LoadFile('x')", '[Unknown.Type]::Run()',
      "[Microsoft.VisualBasic.Interaction]::Shell('git push')",
    ]);
  });
  describe('a setting, a definition or an argument that reaches git', () => {
    refused('powershell', [
      "[Environment]::SetEnvironmentVariable('GIT_DIR','x'); git status", '$env:GIT_DIR=[IO.Path]::GetTempPath(); git status',
      '$a[0]; Set-Item function:f $s; f', '$a[0]; Set-Alias g git; g log', '? push origin main', '? $x origin main', '? { $_ }; & $x', '? { $_ }; iex $x', '? { $_ }; git ($x) y', 'g?t push', 'gi[t] log',
      'git ($s[0]) origin HEAD:main', 'gh ($s[0]) merge 5', '$x = git ($s[0]) origin', 'gh "$($s[0])" merge 5', 'cmd /c ($s[0])',
      'powershell -c ($s[0])', '$s[0] | cmd', 'tool.exe ($s[0]) x', '$s[0]; git push origin HEAD:main', "'[x]'; git push --force", '$s[0] push',
      '[Math]::Abs(1); git -C $d log',
    ]);
  });
  describe('a command assigned to a target that is more than one word', () => {
    const targets = [
      '$r[$i + 1]', '$x[0, 1]', '$x[ 0 ]', '$x[$i - 1]', '$x[$i % 2]', '$x[$i -band 1]', '$x[$i -eq 1]', '[string] $x[$i + 1]',
      '$a[0], $b[$i + 1]', '$b[$i + 1], $a', '$a = $r[$i + 1]', '$x[ [int]$y[0] + 1]', '($x)[$i + 1]', '($x)[0].y',
      '$r[(1)]', '$r[(1) + 1]', '$r[(1)+1]', '$r[$x.IndexOf(1)]', '$r[[Math]::Min(1,2)]', '$x[1..(2)]', '$x[(1)..2]',
      '$x[@{a=1}.a]', '$x[0].y(1).z', "$h['[' + 1]", "$h[']' + 1]", "$h['a=b' + 1]", "$h[']=' + 1]", "$h['=[' + 1]", "$r['[a]=b', '=']",
      '$h["$(1)=" + 1]', '$h["$(\'[\')" + 1]', "$h[@'\n'\n'@.Length + 1]", '$x[\n0]', '$x[$i +\n1]', '$x[$i `\n+ 1]',
    ];
    const commands = [
      'git $s --force origin HEAD:main', 'git push --force origin main', 'git commit -n -m x', 'git commit --amend',
      'git remote set-url origin x', 'git -c alias.z=push z origin HEAD:main', 'gh pr merge 5', 'npm publish',
      'cmd /c "git push --force origin main"', 'bash -c "git push --force"', 'powershell -c "git push --force"',
      "git $s 'a]=b'",
    ];
    for (const target of targets) {
      test(`refused: ${target} = ...`, () => {
        for (const c of commands) for (const op of [' = ', '=', ' += ']) assert.notEqual(ruleOf(target + op + c, 'powershell'), null, target + op + c);
      });
    }
    const root = (c) => evaluateGitCommand(c, { ...leaf, isLeaf: false, shell: 'powershell' })?.level;
    test('root: a hook skip behind such a target is seen', () => {
      for (const t of ['$r[$i + 1]', '$r[(1) + 1]', '$x[0].y(1).z', '($x).y', '$h["a=b"]']) assert.equal(root(`${t} = git commit -n -m x`), 'deny', t);
    });
    test('a command as the value of a hashtable entry is seen', () => {
      for (const c of ['@{ a = git push --force }', '@{a=git commit -n -m x}', "@{ 'a b' = git push --force }"]) {
        assert.equal(root(c), 'deny', c);
        assert.notEqual(ruleOf(c, 'powershell'), null, c);
      }
    });
    test('a long run of assignment signs is decided quickly', () => {
      const start = Date.now();
      assert.notEqual(ruleOf(`$r[(1)] ${'= '.repeat(20000)}git push`, 'powershell'), null);
      assert.ok(Date.now() - start < 2000);
    });
    allowed('powershell', [
      '$r[$i + 1] = git status', '$r[$i + 1] = 5', '$x[$i % 2] += [Math]::Abs($y)', '$a[0], $b[$i + 1] = 1, 2',
      "$h['a=b'] = $r[0]", "@{ n = '[x]'; e = { $_.Items[0] } }", '$r[$i + 1] + $r[0]', 'tool.exe a=b [x]=y',
      "(Get-Process -Id 1).PriorityClass = 'BelowNormal'; $r[0]", '$r[(1) + 1] = $x[0]', '(gi a).IsReadOnly = $false; [Math]::Abs(1)',
    ]);
  });
  test('a script Bash expands before PowerShell reads it is refused', () => {
    assert.equal(ruleOf('powershell -c "[Math]::Abs(1); $X"', 'bash'), 'analysis-limit');
    assert.equal(ruleOf('powershell -c "[Math]::Abs($(cat x))"', 'bash'), 'analysis-limit');
  });
  test('Bash globs keep their meaning', () => {
    for (const c of ['? push', '? -la', 'g?t log', '[ab]c x', '*/git log']) assert.equal(ruleOf(c, 'bash'), 'analysis-limit', c);
  });
});
