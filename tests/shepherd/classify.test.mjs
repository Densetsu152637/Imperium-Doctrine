// shepherd-local boundary checks (DCT-ORIGWF/20 B5 to B23): the classifier is the only authority on what a
// shepherd may answer. Real-filesystem fixtures use a temp tree with links; platform forms use injected envs.
import '../sandbox-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { classify, validateFolders, realEnv, resolveReal, isInside } from '../../scripts/shepherd/classify.mjs';

const WIN = process.platform === 'win32';
const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../scripts/shepherd/classify.mjs');
const SID = 's1';

const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'shep-')));
const folder = path.join(base, 'env');
const outside = path.join(base, 'outside');
const evil = path.join(base, 'env-evil');
for (const d of [folder, path.join(folder, 'sub'), outside, evil]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(folder, 'a.txt'), 'a');
fs.writeFileSync(path.join(outside, 'secret.txt'), 's');

/** Directory link (junction on Windows, which needs no privilege); returns false when links are unavailable. */
function link(target, at) {
  try { fs.symlinkSync(target, at, WIN ? 'junction' : 'dir'); return true; } catch { return false; }
}
const ok = link(outside, path.join(folder, 'out-link'));
const okIn = link(path.join(folder, 'sub'), path.join(folder, 'in-link'));

const read = (p, extra = {}) => ({ session_id: SID, tool: 'read_file', args: { path: p, ...extra } });
const run = (req, folders = [folder], ctx = {}) => classify(req, folders, { ownSession: SID, ...ctx });
const esc = (req, re, folders, ctx) => { const r = run(req, folders, ctx); assert.equal(r.decision, 'escalate', JSON.stringify(req)); if (re) assert.match(r.reason, re); };

test('B5 a file inside the folder is confined, with its rule named (B23)', () => {
  assert.deepEqual(run(read(path.join(folder, 'a.txt'))), { decision: 'confined', rule: 'confined-read' });
  assert.deepEqual(run({ session_id: SID, tool: 'write_file', args: { path: path.join(folder, 'new', 'b.txt'), content: 'x' } }), { decision: 'confined', rule: 'confined-write' });
  assert.equal(run({ session_id: SID, tool: 'list_directory', args: { path: folder } }).rule, 'confined-list');
});

test('B6 B7 dot-dot escalates, even when it would land inside', () => {
  esc(read(`${folder}${path.sep}..${path.sep}x`), /\.\./);
  esc(read(`${folder}${path.sep}sub${path.sep}..${path.sep}..${path.sep}x`), /\.\./);
  esc(read(`${folder}${path.sep}sub${path.sep}..${path.sep}a.txt`), /\.\./);
});

test('B8 a sibling sharing the prefix is outside', () => {
  esc(read(path.join(evil, 'x')), /outside/);
  assert.equal(isInside(path.join(evil, 'x'), folder), false);
});

test('B9 B10 a link pointing outside escalates, one pointing inside is confined', { skip: !ok }, () => {
  esc(read(path.join(folder, 'out-link', 'secret.txt')), /outside/);
  esc({ session_id: SID, tool: 'write_file', args: { path: path.join(folder, 'out-link', 'new.txt'), content: '' } }, /outside/);
  if (okIn) assert.equal(run(read(path.join(folder, 'in-link', 'x.txt'))).decision, 'confined');
});

test('B9 a dangling link escalates', () => {
  const dang = path.join(folder, 'dangling');
  try { fs.symlinkSync(path.join(base, 'nowhere'), dang, WIN ? 'junction' : 'file'); } catch { return; }
  esc(read(dang), /dangling|unresolvable/);
});

test('B11 case: folded on Windows, significant elsewhere', () => {
  const swapped = path.join(folder, 'A.TXT').replace(folder, folder.toUpperCase());
  if (WIN) assert.equal(run(read(swapped)).decision, 'confined');
  else esc(read(swapped));
});

test('B12 mixed separators and 8.3 names resolve before the decision', { skip: !WIN }, () => {
  assert.equal(run(read(`${folder.replace(/\\/g, '/')}/sub\\a.txt`)).decision, 'confined');
  const long = path.join(folder, 'a long name dir');
  fs.mkdirSync(long, { recursive: true });
  fs.writeFileSync(path.join(long, 'file with spaces.txt'), 'x');
  const short = execSync(`for %I in ("${long}") do @echo %~sI`, { encoding: 'utf8', shell: 'cmd.exe' }).trim();
  if (short && short.toLowerCase() !== long.toLowerCase()) {
    assert.equal(resolveReal(short).toLowerCase(), long.toLowerCase());
    assert.equal(run(read(path.join(short, 'file with spaces.txt'))).decision, 'confined');
    // the folder itself named by its short form
    assert.equal(run(read(path.join(long, 'file with spaces.txt')), validateFolders([short]).folders).decision, 'confined');
  }
});

test('B13 unresolvable, relative, glob and variable paths escalate', () => {
  for (const p of ['rel/a.txt', './a.txt', path.join(folder, '*.txt'), path.join(folder, 'a?.txt'), '$HOME/a', '%USERPROFILE%\\a', '~/a', '', 42, null, `${folder}\0x`]) esc(read(p));
  esc(read(path.join(base, 'no', 'such', 'deep', 'x')));
});

test('B14 network, settings, model download, push and delete escalate', () => {
  const cases = [
    [{ tool: 'web_fetch', args: { url: 'https://example.com' } }, /network/],
    [{ tool: 'set_setting', args: { key: 'k', value: 'v' } }, /settings/],
    [{ tool: 'download_model', args: { id: 'x' } }, /model-download/],
    [{ tool: 'run_command', args: { command: 'git push origin main' } }, /push/],
    [{ tool: 'delete_file', args: { path: path.join(outside, 'secret.txt') } }, /delete/],
    [{ tool: 'delete_file', args: { path: path.join(folder, 'a.txt') } }, /delete/],
  ];
  for (const [r, re] of cases) esc({ session_id: SID, ...r }, re);
});

test('B15 any exception in the classifier escalates', () => {
  const env = { ...realEnv(), realpath: () => { throw new Error('boom'); } };
  esc(read(path.join(folder, 'a.txt')), /classifier error|unresolvable/, [folder], { env });
  esc(null);
  esc({ session_id: SID, tool: { toString() { throw new Error('x'); } }, args: {} });
  assert.equal(classify(read(path.join(folder, 'a.txt')), [folder], { ownSession: SID, env: { platform: 'win32', realpath: undefined } }).decision, 'escalate');
});

test('B16 paths resolve at answer time: a retargeted link escalates the second request', { skip: !ok }, () => {
  const l = path.join(folder, 'flip');
  link(path.join(folder, 'sub'), l);
  const req = read(path.join(l, 'f.txt'));
  assert.equal(run(req).decision, 'confined');
  fs.rmSync(l, { recursive: true, force: true });
  link(outside, l);
  assert.equal(run(req).decision, 'escalate');
});

test('B17 several targets: one outside escalates, copy inside to outside escalates', () => {
  const copy = (source, destination) => ({ session_id: SID, tool: 'copy_file', args: { source, destination } });
  assert.equal(run(copy(path.join(folder, 'a.txt'), path.join(folder, 'c.txt'))).rule, 'confined-copy');
  esc(copy(path.join(folder, 'a.txt'), path.join(outside, 'c.txt')), /outside/);
  esc(copy(path.join(outside, 'secret.txt'), path.join(folder, 'c.txt')), /outside/);
  esc({ session_id: SID, tool: 'copy_file', args: { source: path.join(folder, 'a.txt') } }, /listed/);
  esc({ session_id: SID, tool: 'run_command', args: { command: `cat ${path.join(folder, 'a.txt')} && cat ${path.join(outside, 'secret.txt')}` } });
  esc(read(path.join(folder, 'a.txt'), { extra_path: path.join(outside, 'x') }), /unknown argument/);
});

test('B18 running anything escalates, even a script inside the folders', () => {
  const sh = path.join(folder, 'x.sh');
  esc({ session_id: SID, tool: 'run_command', args: { command: sh } }, /execution/);
  esc({ session_id: SID, tool: 'run_command', args: { command: `bash ${sh}` } }, /execution/);
  esc({ session_id: SID, tool: 'execute', args: { path: sh } });
});

test('B19 Windows forms each escalate or resolve inside (injected win32 env)', () => {
  const env = { platform: 'win32', home: 'C:\\Users\\u', lstat: () => { const e = new Error('x'); e.code = 'ENOENT'; throw e; }, realpath: (p) => { if (/^C:\\Env(\\|$)/i.test(p)) return p.replace(/^c:/i, 'C:'); const e = new Error('x'); e.code = 'ENOENT'; throw e; } };
  const forms = ['\\\\?\\C:\\Env\\a.txt', '\\\\.\\C:\\Env\\a.txt', '\\\\server\\share\\a.txt', 'C:a.txt', 'C:\\Env\\a.txt:stream', 'C:\\Env\\a.txt.', 'C:\\Env\\dir \\a.txt', '//?/C:/Env/a.txt'];
  for (const f of forms) esc(read(f), undefined, ['C:\\Env'], { env });
  assert.equal(run(read('c:/env/a.txt'), ['C:\\Env'], { env }).decision, 'confined');
  assert.equal(run(read('C:\\ENV\\SUB\\a.txt'), ['C:\\Env'], { env }).decision, 'confined');
});

test('B20 the folder set comes only from the caller, not from request text', () => {
  esc(read(path.join(outside, 'secret.txt'), { folders: [outside] }), /unknown argument/);
  esc({ session_id: SID, tool: 'read_file', args: { path: path.join(outside, 'secret.txt') }, folders: [outside], env_folders: [outside] }, /outside/);
});

test('B21 over-broad folder sets are refused', () => {
  const home = realEnv().home;
  const env = realEnv();
  for (const bad of [path.parse(base).root, home, path.dirname(home), path.join(home, '.claude')]) {
    const v = validateFolders([bad], { env });
    assert.equal(v.ok, false, bad);
  }
  assert.equal(validateFolders([], { env }).ok, false);
  assert.equal(validateFolders(['rel'], { env }).ok, false);
  assert.equal(validateFolders([path.join(base, 'missing')], { env }).ok, false);
  assert.equal(validateFolders([folder, base], { env, protect: [folder] }).ok, false);
  const good = validateFolders([folder], { env });
  assert.deepEqual(good, { ok: true, folders: [folder] });
});

test('B22 a foreign session is never answered', () => {
  esc({ ...read(path.join(folder, 'a.txt')), session_id: 'other' }, /foreign-session/);
  esc({ tool: 'read_file', args: { path: path.join(folder, 'a.txt') } }, /foreign-session/);
  esc(read(path.join(folder, 'a.txt')), /foreign-session/, [folder], { ownSession: undefined });
});

test('CLI: classify and folders print one JSON line and fail closed', () => {
  const ff = path.join(base, 'folders.json');
  fs.writeFileSync(ff, JSON.stringify([folder]));
  const cli = (args, input) => JSON.parse(spawnSync(process.execPath, [SCRIPT, ...args], { input, encoding: 'utf8' }).stdout);
  assert.deepEqual(cli(['classify', '--folders', ff, '--session', SID], JSON.stringify(read(path.join(folder, 'a.txt')))), { decision: 'confined', rule: 'confined-read' });
  assert.equal(cli(['classify', '--folders', ff, '--session', SID], JSON.stringify(read(path.join(outside, 'secret.txt')))).decision, 'escalate');
  assert.equal(cli(['classify', '--folders', ff, '--session', SID], 'not json').decision, 'escalate');
  assert.equal(cli(['classify', '--folders', path.join(base, 'nope.json'), '--session', SID], '{}').decision, 'escalate');
  assert.equal(cli(['bogus'], '').decision, 'escalate');
  assert.deepEqual(cli(['folders', '--file', ff]), { ok: true, folders: [folder] });
});

test.after(() => fs.rmSync(base, { recursive: true, force: true }));

test('F2 git and Claude control paths escalate even inside the folders', () => {
  for (const p of [path.join(folder, '.git', 'config'), path.join(folder, '.git', 'hooks', 'pre-commit'), path.join(folder, 'sub', '.GIT', 'x'), path.join(folder, 'sub', '.git', 'x'), path.join(folder, '.CLAUDE', 'settings.json'), path.join(folder, '.claude', 'settings.json')]) {
    esc({ session_id: SID, tool: 'write_file', args: { path: p, content: 'x' } }, /control path/);
    esc(read(p), /control path/);
  }
});

test('F4 a path without a drive letter never takes the working drive (injected win32 env)', () => {
  const env = { platform: 'win32', home: 'C:\\Users\\u', lstat: () => { const e = new Error('x'); e.code = 'ENOENT'; throw e; }, realpath: (p) => { if (/^[A-Za-z]:\\?$/.test(p)) { const e = new Error('x'); e.code = 'ENOENT'; throw e; } return p; } };
  for (const f of ['\\Env\\a.txt', '/Env/a.txt', 'Env\\a.txt']) esc(read(f), /drive letter|relative/, ['C:\\Env'], { env });
});

test('F5 edit_file replace_all is a known argument', () => {
  assert.equal(run({ session_id: SID, tool: 'edit_file', args: { path: path.join(folder, 'a.txt'), old_string: 'a', new_string: 'b', replace_all: true } }).rule, 'confined-write');
});

test('F6 writing a hard-linked file escalates, reading it does not', () => {
  const orig = path.join(outside, 'secret.txt');
  const hl = path.join(folder, 'hardlink.txt');
  try { fs.linkSync(orig, hl); } catch { return; }
  esc({ session_id: SID, tool: 'write_file', args: { path: hl, content: 'x' } }, /hard-linked/);
  assert.equal(run(read(hl)).decision, 'confined');
});
