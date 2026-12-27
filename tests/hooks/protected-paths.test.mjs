import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { decisionOf, makeTmp, reasonOf, rmTmp, runHookScript } from './helpers.mjs';
import { handle as codexEdit } from '../../scripts/hooks/owner-edit-gate.mjs';
import { globRegExp, protectedDenial } from '../../scripts/hooks/lib/protected-paths.mjs';

const tmp = fs.realpathSync.native(makeTmp('doctrine-protected-'));
after(() => rmTmp(tmp));

function repo(name, list, gitFile = false) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  if (gitFile) fs.writeFileSync(path.join(dir, '.git'), 'gitdir: elsewhere\n');
  else fs.mkdirSync(path.join(dir, '.git'));
  if (list !== undefined) {
    fs.mkdirSync(path.join(dir, '.doctrine'));
    fs.writeFileSync(path.join(dir, '.doctrine', 'protected-paths'), list);
  }
  return dir;
}

const guarded = repo('guarded', 'ci/\r\nsrc/**/proofs.rs\r\nkani-mutants.sh\r\n*.lock\r\n');
const plain = repo('plain');
const worktree = repo('worktree', 'src/proofs.rs\n', true);
fs.mkdirSync(path.join(guarded, 'ci'));
fs.writeFileSync(path.join(guarded, 'ci', 'gate.sh'), '');

const implementer = { agent_id: 'a1', agent_type: 'doctrine:implementer' };
const gate = (file, who = implementer, tool = 'Edit', cwd = guarded) => runHookScript('intake-gate', {
  hook_event_name: 'PreToolUse', tool_name: tool, session_id: 's', cwd,
  tool_input: tool === 'NotebookEdit' ? { notebook_path: file } : { file_path: file }, ...who,
}, {}, { args: ['--mode', 'pre'] });
const refused = (r, message) => {
  assert.equal(decisionOf(r), 'deny', message);
  assert.match(reasonOf(r), /^DOCTRINE-DENY:protected-path: /);
};

describe('protected paths', () => {
  test('an implementer edit of a protected path is refused', () => {
    for (const tool of ['Edit', 'Write', 'NotebookEdit']) refused(gate(path.join(guarded, 'ci', 'gate.sh'), implementer, tool), tool);
    for (const file of ['ci/new.sh', 'src/proofs.rs', 'src/a/b/proofs.rs', 'kani-mutants.sh', 'Cargo.lock', '.doctrine/protected-paths']) {
      refused(gate(path.join(guarded, file)), file);
    }
    refused(gate(path.join(guarded, 'ci/gate.sh'), { agent_id: 'a', agent_type: 'doctrine-implementer' }), 'Codex name');
  });

  test('other paths, roles, root and repositories without a list pass', () => {
    for (const file of ['src/lib.rs', 'sub/kani-mutants.sh', 'a/Cargo.lock', 'cib/x']) {
      assert.equal(gate(path.join(guarded, file)).stdout, '', file);
    }
    const file = path.join(guarded, 'ci/gate.sh');
    assert.equal(gate(file, { agent_id: 'a', agent_type: 'doctrine:tester' }).stdout, '');
    assert.equal(gate(file, { agent_id: 'a', agent_type: 'general-purpose' }).stdout, '');
    assert.equal(gate(file, { agent_type: 'doctrine:implementer' }).stdout.includes('protected-path'), false);
    assert.equal(gate(path.join(plain, 'ci/gate.sh')).stdout, '');
    assert.equal(gate(path.join(tmp, 'no-repository.txt')).stdout, '');
  });

  test('relative parts and another checkout are resolved before matching', () => {
    refused(gate('ci/gate.sh'), 'relative to cwd');
    refused(gate('src/../ci/gate.sh'), 'dot dot');
    refused(gate('../guarded/ci/gate.sh', implementer, 'Edit', plain), 'from another repository');
    refused(gate(path.join(worktree, 'src', 'proofs.rs'), implementer, 'Edit', plain), 'worktree with a .git file');
    assert.equal(gate(path.join(worktree, 'ci', 'gate.sh')).stdout, '', 'the list of the holding repository counts');
  });

  test('links are followed, to the protected file and out of a protected folder', () => {
    const into = path.join(plain, 'into');
    fs.symlinkSync(path.join(guarded, 'ci'), into, 'junction');
    refused(gate(path.join(into, 'gate.sh')), 'link into the protected folder');
    const out = path.join(guarded, 'ci', 'out');
    fs.symlinkSync(path.join(plain, 'src'), out, 'junction');
    refused(gate(path.join(out, 'x.txt')), 'a protected name that leads elsewhere');
  });

  test('case and Windows name forms are ignored on Windows', { skip: process.platform !== 'win32' }, () => {
    for (const file of ['CI/GATE.SH', 'Src\\Proofs.RS', 'ci./gate.sh', 'kani-mutants.sh::$DATA', 'kani-mutants.sh. ']) {
      refused(gate(`${guarded}\\${file}`), file);
    }
    refused(gate(path.join(guarded, 'ci/gate.sh').toUpperCase()), 'the whole path');
  });

  test('a list that cannot be read refuses implementers only, with the reason', () => {
    const broken = repo('broken');
    fs.mkdirSync(path.join(broken, '.doctrine', 'protected-paths'), { recursive: true });
    const r = gate(path.join(broken, 'src/lib.rs'));
    refused(r);
    assert.match(reasonOf(r), /cannot be read/);
    assert.equal(gate(path.join(broken, 'src/lib.rs'), { agent_id: 'a', agent_type: 'doctrine:tester' }).stdout, '');
  });

  test('a list that is not UTF-8 refuses implementers, as one that cannot be read', () => {
    const bom = Buffer.from([0xff, 0xfe]);
    const lists = {
      utf16le: Buffer.concat([bom, Buffer.from('ci/\r\n', 'utf16le')]),
      utf16nobom: Buffer.from('ci/\r\n', 'utf16le'),
      latin1: Buffer.from('d\u00e9/\n', 'latin1'),
    };
    for (const [name, list] of Object.entries(lists)) {
      const dir = repo(name, list);
      const r = gate(path.join(dir, 'ci/a'));
      refused(r, name);
      assert.match(reasonOf(r), /cannot be read \(not UTF-8 text\)/, name);
      assert.equal(gate(path.join(dir, 'ci/a'), { agent_id: 'a', agent_type: 'doctrine:tester' }).stdout, '', name);
    }
  });

  test('a new file at the root of a substituted drive is resolved', { skip: process.platform !== 'win32' }, () => {
    const subst = (...args) => execFileSync(path.join(process.env.SystemRoot, 'System32', 'subst.exe'), args, { stdio: 'ignore' });
    let drive = null;
    for (const letter of 'ZYXWVUTSRQPONMLKJIHG') {
      if (fs.existsSync(`${letter}:\\`)) continue;
      try { subst(`${letter}:`, path.join(guarded, 'ci')); } catch { continue; }
      drive = `${letter}:`;
      break;
    }
    assert.ok(drive, 'a free drive letter');
    try {
      refused(gate(`${drive}\\new.sh`, implementer, 'Write'), 'new file at the drive root');
      refused(gate(`${drive}\\new\\deeper.sh`, implementer, 'Write'), 'new folder at the drive root');
    } finally {
      subst(drive, '/D');
    }
  });

  test('apply_patch is checked for every file it adds, updates, deletes or moves', () => {
    const patch = (body, who = implementer) => codexEdit({
      hook_event_name: 'PreToolUse', tool_name: 'apply_patch', cwd: guarded,
      tool_input: { command: `*** Begin Patch\n${body}\n*** End Patch` }, ...who,
    });
    for (const body of ['*** Add File: ci/new.sh', '*** Delete File: ci/gate.sh', '*** Update File: src/lib.rs\r\n*** Move to: src/proofs.rs']) {
      assert.equal(patch(body)?.hookSpecificOutput.permissionDecision, 'deny', body);
    }
    assert.equal(patch('*** Update File: src/lib.rs'), null);
    assert.equal(patch('*** Delete File: ci/gate.sh', { agent_id: 'a', agent_type: 'doctrine-tester' }), null);
    assert.equal(patch('nothing readable')?.hookSpecificOutput.permissionDecision, 'deny');
  });

  test('a path the file system gives no real path for is matched as named', (t) => {
    // Some RAM disks and volume drivers have no final-path lookup: lstat reads a file that realpath refuses.
    t.mock.method(fs.realpathSync, 'native', () => { throw Object.assign(new Error('EISDIR'), { code: 'EISDIR' }); });
    const edit = (file) => protectedDenial({
      hook_event_name: 'PreToolUse', tool_name: 'Edit', cwd: guarded, tool_input: { file_path: file }, ...implementer,
    });
    fs.writeFileSync(path.join(plain, 'src', 'here.rs'), '');
    assert.equal(edit(path.join(plain, 'src', 'here.rs')), null, 'no list');
    const denied = edit(path.join(guarded, 'ci', 'gate.sh'));
    assert.match(JSON.stringify(denied), /ci\/gate\.sh is protected by/);
  });

  test('globs: ** crosses folders, * and ? do not', () => {
    const match = (glob, file) => globRegExp(glob, false).test(file);
    assert.ok(match('a/**', 'a/b/c'));
    assert.ok(match('**/x', 'x'));
    assert.ok(match('**/x', 'a/b/x'));
    assert.ok(match('/fuzz/', 'fuzz/t/one'));
    assert.ok(match('a?c.[rs]', 'abc.[rs]'));
    assert.ok(!match('a/*', 'a/b/c'));
    assert.ok(!match('a', 'a/b'));
    assert.ok(!match('#a', 'a'), 'no comments');
  });
});
