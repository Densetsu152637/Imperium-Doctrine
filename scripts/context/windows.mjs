import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { tryCatch } from '../pursue/result.mjs';

const WINDOWS_RUNTIME = /^[a-z]:\\.*\\(?:System32|SysWOW64|SysArm32)\\ntdll\.dll$/i;
const LOCAL_DIRECTORY = /^[a-z]:[\\/][^\x00-\x1f:]+$/i;
const ACL_TIMEOUT_MS = 4000;
const VERIFIED = 'doctrine-private-directory';

// Use Windows PowerShell's built-in .NET Framework APIs, without loading profiles,
// resolving account names, or passing the directory through the command parser.
const CHECK_DACL = String.raw`
$ErrorActionPreference = 'Stop'
$PSModuleAutoLoadingPreference = 'None'
try {
  [Console]::InputEncoding = [Text.UTF8Encoding]::new($false, $true)
  $directory = [Console]::In.ReadToEnd()
  $attributes = [IO.File]::GetAttributes($directory)
  $directoryBit = [IO.FileAttributes]::Directory
  $typeBits = $directoryBit -bor [IO.FileAttributes]::ReparsePoint
  if (($attributes -band $typeBits) -ne $directoryBit) { exit 1 }

  $sections = [Security.AccessControl.AccessControlSections]'Access, Owner'
  $security = [IO.Directory]::GetAccessControl($directory, $sections)
  $descriptor = [Security.AccessControl.RawSecurityDescriptor]::new(
    $security.GetSecurityDescriptorBinaryForm(), 0
  )
  $userSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  $trustedSids = @($userSid, 'S-1-5-18', 'S-1-5-32-544')
  $dacl = $descriptor.DiscretionaryAcl
  if (!$userSid -or $trustedSids -notcontains $descriptor.Owner.Value -or !$dacl) { exit 1 }

  $inheritance = [Security.AccessControl.AceFlags]'ObjectInherit, ContainerInherit'
  $inheritanceBits = $inheritance -bor [Security.AccessControl.AceFlags]'NoPropagateInherit, InheritOnly'
  $userInherits = $false
  foreach ($entry in $dacl) {
    if ($entry.AceType -ne [Security.AccessControl.AceType]::AccessAllowed -or
        $trustedSids -notcontains $entry.SecurityIdentifier.Value) { exit 1 }
    if ($entry.SecurityIdentifier.Value -eq $userSid -and
        ($entry.AceFlags -band $inheritanceBits) -eq $inheritance) {
      $userInherits = $true
    }
  }
  if (!$userInherits) { exit 1 }
  [Console]::Write('doctrine-private-directory')
  exit 0
} catch {
  exit 1
}
`;

function checkDacl(dir) {
  // Anchor the executable in the OS location already used by this process.
  // SystemRoot and PATH values supplied by the caller cannot select the binary.
  const runtime = process.report.getReport().sharedObjects.find((file) => WINDOWS_RUNTIME.test(file));
  if (!runtime) return false;
  const systemRoot = path.win32.dirname(path.win32.dirname(runtime));
  const systemDirectory = path.win32.join(systemRoot, 'System32');
  const executable = path.win32.join(systemDirectory, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const result = spawnSync(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', CHECK_DACL], {
    cwd: systemDirectory,
    env: { SystemRoot: systemRoot, WINDIR: systemRoot, PATH: systemDirectory },
    input: dir,
    encoding: 'utf8',
    windowsHide: true,
    killSignal: 'SIGKILL',
    timeout: ACL_TIMEOUT_MS,
    maxBuffer: 4096,
  });
  return !result.error && result.status === 0 && result.stdout === VERIFIED;
}

/**
 * Verify the DACL of the final canonical Doctrine evidence directory on Windows.
 * Returns false for an unsafe directory or an unavailable check. Leaves ACLs untouched.
 */
export function privateWindowsDirectory(dir) {
  if (process.platform !== 'win32' || typeof dir !== 'string' || !LOCAL_DIRECTORY.test(dir)) return false;
  const verified = tryCatch(() => checkDacl(dir));
  return verified.ok && verified.value;
}
