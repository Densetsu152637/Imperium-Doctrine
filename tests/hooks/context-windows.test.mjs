import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { privateWindowsDirectory } from '../../scripts/context/windows.mjs';
import { makeContextTmp } from './context-fixture.mjs';

const PRIVATE = "evïdence ['private']";
const SHARED = 'shared';
const NO_INHERITANCE = 'no-inheritance';
const FIXTURE_DACL = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false, $true)
$root = [Console]::In.ReadToEnd()
$user = [Security.Principal.WindowsIdentity]::GetCurrent().User
$inherit = [Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit'
$noInheritance = [Security.AccessControl.InheritanceFlags]::None
$noPropagation = [Security.AccessControl.PropagationFlags]::None

$privateAcl = [Security.AccessControl.DirectorySecurity]::new()
$privateAcl.SetAccessRuleProtection($true, $false)
foreach ($sid in @($user.Value, 'S-1-5-18', 'S-1-5-32-544')) {
  $identity = [Security.Principal.SecurityIdentifier]::new($sid)
  $allow = [Security.AccessControl.FileSystemAccessRule]::new(
    $identity, 'FullControl', $inherit, $noPropagation, 'Allow'
  )
  $privateAcl.AddAccessRule($allow)
}
[IO.Directory]::SetAccessControl($root, $privateAcl)
[void][IO.Directory]::CreateDirectory([IO.Path]::Combine($root, "evïdence ['private']"))

$everyone = [Security.Principal.SecurityIdentifier]::new('S-1-1-0')
$expose = [Security.AccessControl.FileSystemAccessRule]::new(
  $everyone, 'ReadAndExecute', $inherit, $noPropagation, 'Allow'
)
$privateAcl.AddAccessRule($expose)
$shared = [IO.Directory]::CreateDirectory([IO.Path]::Combine($root, 'shared'))
$shared.SetAccessControl($privateAcl)
[void][IO.Directory]::CreateDirectory([IO.Path]::Combine($shared.FullName, 'evidence'))

$localAcl = [Security.AccessControl.DirectorySecurity]::new()
$localAcl.SetAccessRuleProtection($true, $false)
$localAllow = [Security.AccessControl.FileSystemAccessRule]::new(
  $user, 'FullControl', $noInheritance, $noPropagation, 'Allow'
)
$localAcl.AddAccessRule($localAllow)
$local = [IO.Directory]::CreateDirectory([IO.Path]::Combine($root, 'no-inheritance'))
$local.SetAccessControl($localAcl)
`;

test('Windows directory ACL check rejects a relative path', () => {
  assert.equal(privateWindowsDirectory('context-index/codex'), false);
});

test('Windows directory ACL check accepts private inheritance and rejects unverifiable or shared storage', {
  skip: process.platform !== 'win32',
}, (t) => {
  const root = makeContextTmp('context-windows-');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const powershell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const setup = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', FIXTURE_DACL], {
    input: root,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 15000,
    maxBuffer: 4096,
  });
  assert.ifError(setup.error);
  assert.equal(setup.status, 0, setup.stderr);
  assert.equal(privateWindowsDirectory(path.join(root, PRIVATE)), true);
  assert.equal(privateWindowsDirectory(path.join(root, SHARED, 'evidence')), false);
  assert.equal(privateWindowsDirectory(path.join(root, NO_INHERITANCE)), false);
  assert.equal(privateWindowsDirectory(path.join(root, 'missing')), false);
});
