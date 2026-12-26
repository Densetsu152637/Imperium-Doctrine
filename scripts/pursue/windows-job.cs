// Windows Job Object owner loaded in memory by Windows PowerShell. The command
// is atomically placed in the job at creation, with no breakaway permission.
using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Win32.SafeHandles;

public static class PursueWindowsJob
{
    private const int BasicAccounting = 1;
    private const int ExtendedLimit = 9;
    private const uint KillOnJobClose = 0x2000;
    private const uint UseStdHandles = 0x100;
    private const uint CreateUnicodeEnvironment = 0x400;
    private const uint ExtendedStartupInfoPresent = 0x80000;
    private const uint CreateNoWindow = 0x08000000;
    private const uint DuplicateSameAccess = 2;
    private const int HandleList = 0x20002;
    private const int JobList = 0x2000D;

    // The command never inherits the control input or the job handle. Closing
    // the last job handle is the supervisor-crash fallback.
    public static int Run(string directory)
    {
        using (var reader = new StreamReader(Console.OpenStandardInput(), Encoding.ASCII))
        {
            bool launched = false;
            try
            {
                using (var job = CreateJobObject(IntPtr.Zero, null))
                {
                    Require(!job.IsInvalid, "create job");
                    var limits = new ExtendedLimits();
                    limits.Basic.LimitFlags = KillOnJobClose;
                    Require(SetInformationJobObject(job, ExtendedLimit, ref limits, SizeOf<ExtendedLimits>()), "set job limits");
                    Publish(directory, "ready", "ready");

                    string command = reader.ReadLine();
                    string environment = reader.ReadLine();
                    if (command == null || environment == null) return 1;
                    var cancellation = Task.Run(() => reader.ReadLine());
                    IntPtr process = Start(job, Decode(command), Convert.FromBase64String(environment));
                    launched = true;
                    using (var child = new SafeFileHandle(process, true))
                    {
                        return Observe(job, child, cancellation, directory);
                    }
                }
            }
            catch (Win32Exception error)
            {
                Publish(directory, "result", (launched ? "unknown " : "error ") + error.Message);
                return 1;
            }
        }
    }

    private static void Publish(string directory, string file, string content)
    {
        string target = Path.Combine(directory, file);
        string temporary = target + ".tmp";
        File.WriteAllText(temporary, content, new UTF8Encoding(false));
        File.Move(temporary, target);
    }

    private static int Observe(SafeFileHandle job, SafeFileHandle child, Task<string> cancellation, string directory)
    {
        bool stopping = false;
        while (true)
        {
            if (!stopping && cancellation.IsCompleted)
            {
                Require(TerminateJobObject(job, 1), "terminate job");
                stopping = true;
            }
            Accounting accounting;
            Require(QueryInformationJobObject(job, BasicAccounting, out accounting, SizeOf<Accounting>(), IntPtr.Zero), "query job");
            if (accounting.ActiveProcesses == 0)
            {
                uint exit;
                Require(GetExitCodeProcess(child, out exit), "read check exit");
                Publish(directory, "result", stopping ? "stopped" : "exit " + unchecked((int)exit));
                return 0;
            }
            Thread.Sleep(15);
        }
    }

    private static IntPtr Start(SafeFileHandle job, string command, byte[] environment)
    {
        using (var input = OpenNullInput())
        using (var output = DuplicateStandardHandle(-11))
        using (var error = DuplicateStandardHandle(-12))
        using (var attributes = new ProcessAttributes())
        {
            attributes.Set(HandleList, input.DangerousGetHandle(), output.DangerousGetHandle(), error.DangerousGetHandle());
            attributes.Set(JobList, job.DangerousGetHandle());
            var startup = new StartupInfoEx();
            startup.Info.Size = SizeOf<StartupInfoEx>();
            startup.Info.Flags = UseStdHandles;
            startup.Info.StdInput = input.DangerousGetHandle();
            startup.Info.StdOutput = output.DangerousGetHandle();
            startup.Info.StdError = error.DangerousGetHandle();
            startup.Attributes = attributes.Handle;

            ProcessInfo child;
            uint flags = CreateUnicodeEnvironment | ExtendedStartupInfoPresent | CreateNoWindow;
            Require(CreateProcess(null, new StringBuilder(command), IntPtr.Zero, IntPtr.Zero, true, flags,
                environment, null, ref startup, out child), "start check in job");
            using (var thread = new SafeFileHandle(child.Thread, true))
            {
                return child.Process;
            }
        }
    }

    private static SafeFileHandle OpenNullInput()
    {
        const uint read = 0x80000000;
        const uint shareReadWrite = 3;
        const uint openExisting = 3;
        var attributes = new SecurityAttributes { Size = SizeOf<SecurityAttributes>(), InheritHandle = true };
        SafeFileHandle input = CreateFile("NUL", read, shareReadWrite, ref attributes, openExisting, 0, IntPtr.Zero);
        Require(!input.IsInvalid, "open check input");
        return input;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct SecurityAttributes
    {
        public uint Size;
        public IntPtr SecurityDescriptor;
        public bool InheritHandle;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern SafeFileHandle CreateFile(string name, uint access, uint share, ref SecurityAttributes attributes,
        uint disposition, uint flags, IntPtr template);

    private static SafeFileHandle DuplicateStandardHandle(int id)
    {
        var current = new IntPtr(-1);
        SafeFileHandle copy;
        Require(DuplicateHandle(current, GetStdHandle(id), current, out copy, 0, true, DuplicateSameAccess),
            "duplicate check standard handle");
        return copy;
    }

    private static string Decode(string message)
    {
        return Encoding.Unicode.GetString(Convert.FromBase64String(message));
    }

    private static uint SizeOf<T>() { return (uint)Marshal.SizeOf(typeof(T)); }

    private static void Require(bool success, string operation)
    {
        if (!success)
        {
            int code = Marshal.GetLastWin32Error();
            throw new Win32Exception(code, operation + " (Windows error " + code + ")");
        }
    }

    private sealed class ProcessAttributes : IDisposable
    {
        private readonly System.Collections.Generic.List<IntPtr> values =
            new System.Collections.Generic.List<IntPtr>();
        public readonly IntPtr Handle;

        public ProcessAttributes()
        {
            IntPtr length = IntPtr.Zero;
            InitializeProcThreadAttributeList(IntPtr.Zero, 2, 0, ref length);
            Require(length != IntPtr.Zero, "size check process attributes");
            Handle = Marshal.AllocHGlobal(length);
            if (!InitializeProcThreadAttributeList(Handle, 2, 0, ref length))
            {
                int code = Marshal.GetLastWin32Error();
                Marshal.FreeHGlobal(Handle);
                throw new Win32Exception(code, "initialize check process attributes (Windows error " + code + ")");
            }
        }

        public void Set(int id, params IntPtr[] handles)
        {
            int bytes = IntPtr.Size * handles.Length;
            IntPtr storage = Marshal.AllocHGlobal(bytes);
            values.Add(storage);
            Marshal.Copy(handles, 0, storage, handles.Length);
            Require(UpdateProcThreadAttribute(Handle, 0, new IntPtr(id), storage, new IntPtr(bytes), IntPtr.Zero, IntPtr.Zero),
                "set check process attribute");
        }

        public void Dispose()
        {
            DeleteProcThreadAttributeList(Handle);
            foreach (IntPtr value in values) Marshal.FreeHGlobal(value);
            Marshal.FreeHGlobal(Handle);
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct BasicLimits
    {
        public long ProcessTime, JobTime;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSet, MaximumWorkingSet;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint Priority, SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ExtendedLimits
    {
        public BasicLimits Basic;
        public ulong ReadOps, WriteOps, OtherOps, ReadBytes, WriteBytes, OtherBytes;
        public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Accounting
    {
        public long UserTime, KernelTime, PeriodUserTime, PeriodKernelTime;
        public uint PageFaults, TotalProcesses, ActiveProcesses, TerminatedProcesses;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct StartupInfo
    {
        public uint Size;
        public IntPtr Reserved, Desktop, Title;
        public uint X, Y, Width, Height, XChars, YChars, Fill, Flags;
        public ushort ShowWindow, ReservedSize;
        public IntPtr ReservedData, StdInput, StdOutput, StdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct StartupInfoEx
    {
        public StartupInfo Info;
        public IntPtr Attributes;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ProcessInfo
    {
        public IntPtr Process, Thread;
        public uint ProcessId, ThreadId;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern SafeFileHandle CreateJobObject(IntPtr attributes, string name);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetInformationJobObject(SafeFileHandle job, int type, ref ExtendedLimits info, uint size);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool QueryInformationJobObject(SafeFileHandle job, int type, out Accounting info, uint size, IntPtr returned);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool TerminateJobObject(SafeFileHandle job, uint exit);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetExitCodeProcess(SafeFileHandle process, out uint exit);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr bytes);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool UpdateProcThreadAttribute(IntPtr list, int flags, IntPtr id, IntPtr value, IntPtr size,
        IntPtr previous, IntPtr returned);

    [DllImport("kernel32.dll")]
    private static extern void DeleteProcThreadAttributeList(IntPtr list);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CreateProcess(string application, StringBuilder command, IntPtr processAttributes,
        IntPtr threadAttributes, bool inheritHandles, uint flags, byte[] environment, string directory,
        ref StartupInfoEx startup, out ProcessInfo process);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr GetStdHandle(int id);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool DuplicateHandle(IntPtr sourceProcess, IntPtr source, IntPtr targetProcess,
        out SafeFileHandle target, uint access, bool inherit, uint options);
}
