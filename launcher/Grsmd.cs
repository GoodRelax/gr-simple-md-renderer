using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime;
using System.Runtime.InteropServices;
using System.Runtime.Versioning;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Win32;
using Microsoft.Win32.SafeHandles;

[assembly: AssemblyTitle("GRSMD")]
[assembly: AssemblyProduct("GR Simple Markdown")]
[assembly: AssemblyVersion("1.0.0.0")]
// Why: Without this mark .NET refuses each path over 260 characters, also with the prefix of a device path.
[assembly: TargetFramework(".NETFramework,Version=v4.8", FrameworkDisplayName = ".NET Framework 4.8")]

internal enum Guard { None, HasOtherLink, HasOpenAnswer, HasWholeRequest }

internal enum HelperState { AwaitingPage, LinkedWithCopy, ClosingWithCopy, Linked, Closing, Finishing, Ended }
internal enum HelperTrigger { LinkOpened, LinkClosed, AnswerEnded, KeepTimeExpired, GraceTimeExpired }
internal enum HelperEffect { StartGraceTimer, StopGraceTimer, RequestCopyDeletion }

internal enum CopyState { Kept, Deleting, Blocked, Deleted }
internal enum CopyTrigger { DeletionRequested, CopyDeleted, DeletionFailed, RetryTimeExpired }
internal enum CopyEffect { DeleteCopy, StartRetryTimer }

internal enum ConnectionState { Receiving, Working, Answering, Linking, Linked, Closed }
internal enum ConnectionTrigger
{
    RequestMalformed, RequestAnswerable, LinkRequested, ReadRequested, WriteRequested,
    LinkedOpeningRequested, FileWorkFinished, AnswerSent, ConnectionLost, RequestTimeExpired
}
internal enum ConnectionEffect
{
    StartRequestTimer, StopRequestTimer, ReadTarget, SaveTarget, OpenLinked, SendAnswer, WatchLink, CloseConnection,
    TellLinkOpened, TellLinkClosed, TellAnswerEnded
}

internal enum TimerState { Stopped, Running }
internal enum TimerTrigger { TimerStarted, TimerStopped, TimerElapsed }
internal enum TimerEffect { SetDueTime, TellOwner }

/// Spec: 5.3.
/// Why: The rows have the form of the tables of the specification, so the tests compare the two cell by cell.
internal static class StateTables
{
    public const string Helper = @"
| Event | awaitingPage | linkedWithCopy | closingWithCopy | linked | closing | finishing |
| --- | --- | --- | --- | --- | --- | --- |
| linkOpened | linkedWithCopy | ignore | linkedWithCopy / stopGraceTimer | ignore | linked / stopGraceTimer | linked |
| linkClosed | error | [hasOtherLink] ignore; [else] closingWithCopy / startGraceTimer | error | [hasOtherLink] ignore; [else] closing / startGraceTimer | error | error |
| answerEnded | ignore | ignore | ignore | ignore | ignore | [hasOpenAnswer] ignore; [else] ended |
| keepTimeExpired | [hasOpenAnswer] finishing / requestCopyDeletion; [else] ended / requestCopyDeletion | linked / requestCopyDeletion | closing / requestCopyDeletion | error | error | error |
| graceTimeExpired | error | error | awaitingPage | error | [hasOpenAnswer] finishing; [else] ended | error |
";

    public const string Copy = @"
| Event | kept | deleting | blocked | deleted |
| --- | --- | --- | --- | --- |
| deletionRequested | deleting / deleteCopy | error | error | error |
| copyDeleted | error | deleted | error | error |
| deletionFailed | error | blocked / startRetryTimer | error | error |
| retryTimeExpired | error | error | deleting / deleteCopy | error |
";

    public const string Connection = @"
| Event | receiving | working | answering | linking | linked | closed |
| --- | --- | --- | --- | --- | --- | --- |
| requestMalformed | closed / stopRequestTimer, closeConnection | error | error | error | error | ignore |
| requestAnswerable | answering / startRequestTimer, sendAnswer | error | error | error | error | ignore |
| linkRequested | linking / startRequestTimer, sendAnswer | error | error | error | error | ignore |
| readRequested | working / stopRequestTimer, readTarget | error | error | error | error | ignore |
| writeRequested | working / stopRequestTimer, saveTarget | error | error | error | error | ignore |
| linkedOpeningRequested | working / stopRequestTimer, openLinked | error | error | error | error | ignore |
| fileWorkFinished | error | answering / startRequestTimer, sendAnswer | error | error | error | error |
| answerSent | error | error | closed / stopRequestTimer, closeConnection, tellAnswerEnded | linked / stopRequestTimer, watchLink, tellLinkOpened | error | ignore |
| connectionLost | closed / stopRequestTimer, closeConnection | error | closed / stopRequestTimer, closeConnection, tellAnswerEnded | closed / stopRequestTimer, closeConnection, tellAnswerEnded | closed / closeConnection, tellLinkClosed | ignore |
| requestTimeExpired | [hasWholeRequest] ignore; [else] closed / closeConnection | error | closed / closeConnection, tellAnswerEnded | closed / closeConnection, tellAnswerEnded | error | error |
";

    public const string Timer = @"
| Event | stopped | running |
| --- | --- | --- |
| timerStarted | running / setDueTime | running / setDueTime |
| timerStopped | ignore | stopped |
| timerElapsed | error | stopped / tellOwner |
";
}

internal sealed class Transition<TState, TEffect>
{
    public Guard Guard;
    public bool IsIgnored;
    public TState Target;
    public List<TEffect> Effects = new List<TEffect>();
}

/// Spec: 5.3.
internal sealed class StateMachine<TState, TTrigger, TEffect>
{
    private readonly Dictionary<TTrigger, Dictionary<TState, List<Transition<TState, TEffect>>>> table;
    private readonly Action<TEffect> perform;
    private readonly Func<Guard, bool> isTrue;

    public TState CurrentState { get; private set; }

    /// @purity non-pure
    public StateMachine(string table, TState initial, Action<TEffect> perform, Func<Guard, bool> isTrue = null)
    {
        this.table = ReadTable(table);
        this.perform = perform;
        this.isTrue = isTrue;
        CurrentState = initial;
    }

    /// Why: An event that cannot come is a fault of the helper, so the helper ends as after any other fault, and the page goes on without a link.
    /// @purity non-pure
    public void Take(TTrigger trigger)
    {
        List<Transition<TState, TEffect>> cell = table[trigger][CurrentState];
        if (cell == null) throw new InvalidOperationException("Unexpected event");
        Transition<TState, TEffect> next = cell.Find(IsOpen);
        if (next.IsIgnored) return;
        CurrentState = next.Target;
        foreach (TEffect effect in next.Effects) perform(effect);
    }

    /// @purity semi-pure-mutable
    private bool IsOpen(Transition<TState, TEffect> transition)
    {
        return transition.Guard == Guard.None || isTrue(transition.Guard);
    }

    /// @purity pure
    private static Dictionary<TTrigger, Dictionary<TState, List<Transition<TState, TEffect>>>> ReadTable(string text)
    {
        string[] rows = text.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
        string[] states = CellsOf(rows[0]);
        var table = new Dictionary<TTrigger, Dictionary<TState, List<Transition<TState, TEffect>>>>();
        for (int row = 2; row < rows.Length; row++)
        {
            string[] cells = CellsOf(rows[row]);
            var bySource = new Dictionary<TState, List<Transition<TState, TEffect>>>();
            for (int i = 1; i < cells.Length; i++) bySource.Add(Named<TState>(states[i]), ReadCell(cells[i]));
            table.Add(Named<TTrigger>(cells[0]), bySource);
        }
        return table;
    }

    /// @purity pure
    private static string[] CellsOf(string row)
    {
        return Array.ConvertAll(row.Trim().Trim('|').Split('|'), Trimmed);
    }

    /// @purity pure
    private static List<Transition<TState, TEffect>> ReadCell(string text)
    {
        if (text == "error") return null;
        return new List<string>(text.Split(';')).ConvertAll(ReadTransition);
    }

    /// @purity pure
    private static Transition<TState, TEffect> ReadTransition(string text)
    {
        var transition = new Transition<TState, TEffect>();
        text = text.Trim();
        if (text[0] == '[')
        {
            int end = text.IndexOf(']');
            string guard = text.Substring(1, end - 1);
            if (guard != "else") transition.Guard = Named<Guard>(guard);
            text = text.Substring(end + 1).Trim();
        }
        transition.IsIgnored = text == "ignore";
        if (transition.IsIgnored) return transition;
        string[] parts = text.Split('/');
        transition.Target = Named<TState>(parts[0].Trim());
        if (parts.Length > 1) transition.Effects.AddRange(Array.ConvertAll(parts[1].Split(','), Named<TEffect>));
        return transition;
    }

    /// @purity pure
    private static TName Named<TName>(string text)
    {
        return (TName)Enum.Parse(typeof(TName), text.Trim(), true);
    }

    /// @purity pure
    private static string Trimmed(string text)
    {
        return text.Trim();
    }
}

/// Spec: 5.3.
/// Why: The clock never goes back, so a change of the time of the PC neither keeps the copy nor ends the helper early.
internal sealed class HelperTimer
{
    private readonly Stopwatch clock;
    private readonly TimeSpan limit;
    private readonly Action tellOwner;
    private readonly StateMachine<TimerState, TimerTrigger, TimerEffect> machine;
    private TimeSpan dueAt;

    /// @purity non-pure
    public HelperTimer(Stopwatch clock, int limitSeconds, Action tellOwner)
    {
        this.clock = clock;
        this.tellOwner = tellOwner;
        limit = TimeSpan.FromSeconds(limitSeconds);
        machine = new StateMachine<TimerState, TimerTrigger, TimerEffect>(StateTables.Timer, TimerState.Stopped, Perform);
    }

    /// @purity non-pure
    public void Start() { machine.Take(TimerTrigger.TimerStarted); }

    /// @purity non-pure
    public void Stop() { machine.Take(TimerTrigger.TimerStopped); }

    /// Summary: The method shall return the time until the timer elapses, or null while the timer is stopped.
    /// @purity semi-pure-mutable
    public TimeSpan? Remaining()
    {
        if (machine.CurrentState == TimerState.Stopped) return null;
        TimeSpan left = dueAt - clock.Elapsed;
        return left > TimeSpan.Zero ? left : TimeSpan.Zero;
    }

    /// @purity non-pure
    public void ElapseWhenDue()
    {
        if (Remaining() == TimeSpan.Zero) machine.Take(TimerTrigger.TimerElapsed);
    }

    /// @purity non-pure
    private void Perform(TimerEffect effect)
    {
        switch (effect)
        {
            case TimerEffect.SetDueTime: dueAt = clock.Elapsed + limit; break;
            case TimerEffect.TellOwner: tellOwner(); break;
            default: throw new ArgumentOutOfRangeException("effect");
        }
    }
}

/// Spec: 5.3.
/// Summary: The class shall hand the events to the state machines one at a time, and finish all that came from an event before the next event.
/// Why: Only this loop waits. Files and connections do their work elsewhere and send an event at the end, so a slow page or disk stops neither a timer nor another request.
internal sealed class EventDispatcher
{
    private readonly BlockingCollection<Action> arrived = new BlockingCollection<Action>();
    private readonly Queue<Action> followUps = new Queue<Action>();
    private readonly List<HelperTimer> timers = new List<HelperTimer>();
    private readonly Stopwatch clock = Stopwatch.StartNew();

    /// @purity non-pure
    public HelperTimer NewTimer(int limitSeconds, Action tellOwner)
    {
        var timer = new HelperTimer(clock, limitSeconds, delegate { followUps.Enqueue(tellOwner); });
        timers.Add(timer);
        return timer;
    }

    /// @purity non-pure
    public void Remove(HelperTimer timer) { timers.Remove(timer); }

    /// Summary: The method shall queue an event from outside a transition, from any thread.
    /// @purity non-pure
    public void Post(Action takeEvent) { arrived.Add(takeEvent); }

    /// Summary: The method shall queue an event that a transition raises, before all events from outside.
    /// @purity non-pure
    public void Raise(Action takeEvent) { followUps.Enqueue(takeEvent); }

    /// @purity non-pure
    public void RunUntil(Func<bool> isEnded)
    {
        while (!isEnded())
        {
            Action takeEvent;
            if (arrived.TryTake(out takeEvent, WaitMs())) Finish(takeEvent);
            foreach (HelperTimer timer in timers.ToArray())
            {
                if (!isEnded()) Finish(timer.ElapseWhenDue);
            }
        }
    }

    /// @purity non-pure
    private void Finish(Action takeEvent)
    {
        takeEvent();
        while (followUps.Count > 0) followUps.Dequeue()();
    }

    /// @purity semi-pure-mutable
    private int WaitMs()
    {
        double shortest = double.PositiveInfinity;
        foreach (HelperTimer timer in timers)
        {
            TimeSpan? left = timer.Remaining();
            if (left.HasValue) shortest = Math.Min(shortest, left.Value.TotalMilliseconds);
        }
        return double.IsPositiveInfinity(shortest) ? Timeout.Infinite : (int)Math.Ceiling(shortest);
    }
}

internal sealed class Answer
{
    private static readonly byte[] NoBytes = new byte[0];

    public readonly int Status;
    public readonly long? LastModifiedMs;
    public readonly byte[] Body;
    public readonly bool IsLink;
    public readonly FileInformation? Identity;
    /// Summary: The field shall hold the name of the file with the new content when the document has lost its name, or null.
    public readonly string KeptName;

    /// @purity pure
    public Answer(int status, long? lastModifiedMs = null, byte[] body = null, bool isLink = false, string keptName = null, FileInformation? identity = null)
    {
        Identity = identity;
        KeptName = keptName;
        Status = status;
        LastModifiedMs = lastModifiedMs;
        Body = body ?? NoBytes;
        IsLink = isLink;
    }
}

[StructLayout(LayoutKind.Sequential)]
internal struct FileInformation
{
    public uint Attributes;
    public System.Runtime.InteropServices.ComTypes.FILETIME CreationTime;
    public System.Runtime.InteropServices.ComTypes.FILETIME LastAccessTime;
    public System.Runtime.InteropServices.ComTypes.FILETIME LastWriteTime;
    public uint VolumeSerialNumber;
    public uint SizeHigh;
    public uint SizeLow;
    public uint LinkCount;
    public uint IndexHigh;
    public uint IndexLow;

    /// @purity pure
    public bool HasIdentity { get { return IndexHigh != 0 || IndexLow != 0; } }

    /// @purity pure
    public long LastWriteTicks { get { return ((long)LastWriteTime.dwHighDateTime << 32) | (uint)LastWriteTime.dwLowDateTime; } }

    /// @purity pure
    public bool IsSameFileAs(FileInformation other)
    {
        return VolumeSerialNumber == other.VolumeSerialNumber && IndexHigh == other.IndexHigh && IndexLow == other.IndexLow;
    }
}

[StructLayout(LayoutKind.Sequential)]
internal struct FileAttributeTag
{
    public uint Attributes;
    public uint ReparseTag;
}

[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
internal struct FoundFile
{
    public uint Attributes;
    public System.Runtime.InteropServices.ComTypes.FILETIME CreationTime;
    public System.Runtime.InteropServices.ComTypes.FILETIME LastAccessTime;
    public System.Runtime.InteropServices.ComTypes.FILETIME LastWriteTime;
    public uint SizeHigh;
    public uint SizeLow;
    public uint ReparseTag;
    public uint Reserved;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string Name;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 14)] public string ShortName;
}

[StructLayout(LayoutKind.Sequential)]
internal struct SecurityAttributes
{
    public int Size;
    public IntPtr Descriptor;
    public int IsInheritable;
}

[StructLayout(LayoutKind.Sequential)]
internal struct ChildStartup
{
    public int Size;
    public IntPtr Reserved, Desktop, Title;
    public uint X, Y, Width, Height, Columns, Rows, Fill, Flags;
    public ushort ShowWindow, ReservedSize;
    public IntPtr ReservedBytes, Input, Output, Error;
}

[StructLayout(LayoutKind.Sequential)]
internal struct ChildProcess
{
    public IntPtr Process, Thread;
    public uint ProcessId, ThreadId;
}

internal static class NativeMethods
{
    /// @purity non-pure
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    internal static extern bool CreateProcess(string executable, StringBuilder command, IntPtr processSecurity,
        IntPtr threadSecurity, bool inheritsHandles, uint flags, IntPtr environment, string directory,
        ref ChildStartup startup, out ChildProcess child);

    /// @purity semi-pure-mutable
    [DllImport("shlwapi.dll", CharSet = CharSet.Unicode)]
    internal static extern int AssocQueryString(uint flags, uint field, string association, string verb,
        StringBuilder value, ref uint length);

    /// @purity non-pure
    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    internal static extern bool SetFileInformationByHandle(SafeFileHandle file, int informationClass, byte[] information, uint size);

    /// @purity semi-pure-mutable
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    internal static extern uint GetFinalPathNameByHandle(SafeFileHandle file, StringBuilder path, uint size, uint flags);

    /// @purity semi-pure-mutable
    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    internal static extern bool GetFileInformationByHandle(SafeFileHandle file, out FileInformation information);

    /// @purity semi-pure-mutable
    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    internal static extern bool GetFileInformationByHandleEx(SafeFileHandle file, int informationClass, out FileAttributeTag information, uint size);

    /// @purity non-pure
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    internal static extern SafeFileHandle CreateFile(string path, uint access, FileShare sharing, IntPtr security, FileMode mode, uint flags, IntPtr template);

    /// @purity non-pure
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    internal static extern bool ConvertStringSecurityDescriptorToSecurityDescriptor(string text, uint revision, out IntPtr descriptor, IntPtr size);

    /// @purity non-pure
    [DllImport("advapi32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    internal static extern bool SetKernelObjectSecurity(SafeFileHandle file, uint information, byte[] descriptor);

    /// @purity semi-pure-mutable
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    internal static extern bool GetVolumePathName(string path, StringBuilder root, uint size);

    /// @purity semi-pure-mutable
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    internal static extern IntPtr FindFirstFile(string path, out FoundFile found);

    /// @purity non-pure
    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    internal static extern bool FindClose(IntPtr search);

    /// @purity semi-pure-mutable
    [DllImport("kernel32.dll", SetLastError = true)]
    internal static extern IntPtr GetStdHandle(int stream);

    /// @purity non-pure
    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    internal static extern bool SetStdHandle(int stream, IntPtr handle);

    /// @purity non-pure
    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    internal static extern bool CloseHandle(IntPtr handle);

    /// @purity semi-pure-mutable
    [DllImport("kernelbase.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    internal static extern bool CompareObjectHandles(IntPtr first, IntPtr second);

    /// @purity non-pure
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    internal static extern int MessageBox(IntPtr owner, string text, string title, uint style);
}

/// Spec: FR-L67.
internal static class DevicePath
{
    private const string Prefix = @"\\?\";

    /// Why: Windows takes a path over 260 characters only with this prefix.
    /// @purity pure
    public static string Of(string fullPath)
    {
        if (fullPath.StartsWith(Prefix, StringComparison.Ordinal) || fullPath.StartsWith(@"\\.\", StringComparison.Ordinal)) return fullPath;
        return fullPath.StartsWith(@"\\", StringComparison.Ordinal) ? Prefix + @"UNC\" + fullPath.Substring(2) : Prefix + fullPath;
    }
}

/// Spec: 5.3.
/// Summary: The class shall tell what Windows reports about an opened file or folder, whatever path led to it.
internal static class OpenedPlace
{
    private const int MaxPathLength = 32768;
    private const uint NameAsOpened = 8;
    private const uint NameOfDevice = 2;

    /// Why: Some drives have no name of the DOS form, so the name of the device stands in.
    /// @purity semi-pure-mutable
    public static string Of(SafeFileHandle handle)
    {
        var name = new StringBuilder(MaxPathLength);
        foreach (uint flags in new[] { NameAsOpened, NameAsOpened | NameOfDevice })
        {
            uint size = NativeMethods.GetFinalPathNameByHandle(handle, name, (uint)name.Capacity, flags);
            if (size > 0 && size < name.Capacity) return name.ToString();
        }
        throw new IOException("The place of the file is unknown");
    }

    /// @purity semi-pure-mutable
    public static FileInformation InformationOf(SafeFileHandle handle)
    {
        FileInformation information;
        if (!NativeMethods.GetFileInformationByHandle(handle, out information)) throw new IOException("No file information");
        return information;
    }

    /// Summary: The method shall return the folder in which the drive or the share starts that holds the place, without a separator at the end.
    /// @purity semi-pure-mutable
    public static string VolumeOf(string place)
    {
        var root = new StringBuilder(MaxPathLength);
        if (!NativeMethods.GetVolumePathName(place, root, (uint)root.Capacity)) throw new IOException("The drive of the folder is unknown");
        return root.ToString().TrimEnd('\\');
    }
}

/// Spec: FR-L64 and FR-L76.
/// Summary: The class shall find the links on a path: the folders and files that stand for another place.
/// Why: Windows asks the other place, which can be another PC, as soon as a program opens a link. The parent folder tells what a name is without that.
internal static class PathLinks
{
    // Why: Windows sets this bit for each kind of link, and not for a file whose content a cloud service still holds.
    private const uint StandsForOtherPlace = 0x20000000;
    private static readonly IntPtr NoSearch = new IntPtr(-1);

    /// @purity semi-pure-mutable
    /// @returns the length of the path up to each link
    public static List<int> On(string path)
    {
        return PartEndsOf(path).FindAll(delegate(int end) { return IsLink(path.Substring(0, end)); });
    }

    /// Why: The search ends at the first new link, because the next part would already be behind it.
    /// @purity semi-pure-mutable
    /// @param known - the links that may be there, as On returns them
    public static bool HasOther(string path, List<int> known)
    {
        return PartEndsOf(path).Exists(delegate(int end) { return !known.Contains(end) && IsLink(path.Substring(0, end)); });
    }

    /// @purity pure
    private static List<int> PartEndsOf(string path)
    {
        var ends = new List<int>();
        for (int at = path.IndexOf('\\', Path.GetPathRoot(path).Length); at >= 0; at = path.IndexOf('\\', at + 1)) ends.Add(at);
        ends.Add(path.Length);
        return ends;
    }

    /// @purity semi-pure-mutable
    private static bool IsLink(string path)
    {
        uint? tag = ReadTag(path);
        return tag.HasValue && IsLinkTag(tag.Value);
    }

    /// @purity pure
    public static bool IsLinkTag(uint tag)
    {
        return (tag & StandsForOtherPlace) != 0;
    }

    /// Why: Delete sharing permits another file to take the name during the check.
    /// @purity semi-pure-mutable
    public static bool CheckIsLink(SafeFileHandle handle, FileInformation identity)
    {
        if (((FileAttributes)identity.Attributes & FileAttributes.ReparsePoint) == 0) return false;
        const int FileAttributeTagInfo = 9;
        FileAttributeTag information;
        if (!NativeMethods.GetFileInformationByHandleEx(handle, FileAttributeTagInfo, out information, (uint)Marshal.SizeOf(typeof(FileAttributeTag))))
            throw new IOException("Cannot identify the reparse point", new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error()));
        if (information.ReparseTag == 0) throw new IOException("The reparse tag is unknown");
        return IsLinkTag(information.ReparseTag);
    }

    /// @purity semi-pure-mutable
    /// @returns the kind of the special file, 0 for a plain one, or null when Windows does not describe the path
    public static uint? ReadTag(string path)
    {
        FoundFile found;
        IntPtr search = NativeMethods.FindFirstFile(path, out found);
        if (search == NoSearch) return null;
        NativeMethods.FindClose(search);
        return ((FileAttributes)found.Attributes & FileAttributes.ReparsePoint) == 0 ? 0 : found.ReparseTag;
    }
}

/// Spec: FR-L52.
internal static class InheritedAccess
{
    private const uint ReadAttributes = 0x80;
    private const uint ChangeAccessRules = 0x00040000;
    private const uint OpenReparsePoint = 0x00200000;
    private const uint AccessRules = 4;

    /// Summary: The method shall give a saved file the access rules with the marks of inheritance that the target had.
    /// Why: The drive takes the rules as they are given and adds none of the folder. Without the marks the file has the same rules, so a failure leaves the save as it is.
    /// @purity non-pure
    public static void TryRestore(string path, FileInformation expected, byte[] descriptor)
    {
        using (SafeFileHandle file = NativeMethods.CreateFile(path, ReadAttributes | ChangeAccessRules, FileShare.ReadWrite | FileShare.Delete,
            IntPtr.Zero, FileMode.Open, OpenReparsePoint, IntPtr.Zero))
        {
            if (file.IsInvalid) return;
            try { if (!OpenedPlace.InformationOf(file).IsSameFileAs(expected)) return; }
            catch (IOException) { return; }
            NativeMethods.SetKernelObjectSecurity(file, AccessRules, descriptor);
        }
    }
}

/// Spec: FR-L15, FR-L52 and FR-L57.
/// Why: A name can belong to another file as soon as the handle used for the check closes.
internal static class FileChange
{
    private const uint ReadAccess = 0x80000000;
    private const uint DeleteAccess = 0x00010000;
    private const uint OpenReparsePoint = 0x00200000;
    private const int FileRenameInfo = 3;
    private const int FileDispositionInfo = 4;
    private const int FileNotFound = 2;
    private const int PathNotFound = 3;

    /// @purity non-pure
    public static FileStream Open(string path, out FileInformation identity, bool requestsDeletion = true)
    {
        uint access = ReadAccess | (requestsDeletion ? DeleteAccess : 0);
        SafeFileHandle handle = NativeMethods.CreateFile(DevicePath.Of(path), access, FileShare.Read | FileShare.Delete,
            IntPtr.Zero, FileMode.Open, OpenReparsePoint, IntPtr.Zero);
        if (handle.IsInvalid)
        {
            int error = Marshal.GetLastWin32Error();
            handle.Dispose();
            if (error == FileNotFound) throw new FileNotFoundException("The file is gone", path);
            if (error == PathNotFound) throw new DirectoryNotFoundException("The folder is gone");
            throw new IOException("Cannot open the file for a checked change", new System.ComponentModel.Win32Exception(error));
        }
        try
        {
            identity = OpenedPlace.InformationOf(handle);
            if (!identity.HasIdentity || PathLinks.CheckIsLink(handle, identity))
                throw new IOException("The file cannot be identified safely");
            return new FileStream(handle, FileAccess.Read);
        }
        catch
        {
            handle.Dispose();
            throw;
        }
    }

    /// @purity non-pure
    public static bool TryDelete(FileStream file)
    {
        byte[] disposition = { 1, 0, 0, 0 };
        return NativeMethods.SetFileInformationByHandle(file.SafeFileHandle, FileDispositionInfo, disposition, (uint)disposition.Length);
    }

    /// Why: The native structure has a pointer-sized alignment before RootDirectory on both Windows architectures.
    /// @purity pure
    public static byte[] RenameInformation(string destination)
    {
        int lengthOffset = 2 * IntPtr.Size;
        int nameOffset = lengthOffset + sizeof(int);
        char[] name = DevicePath.Of(destination).ToCharArray();
        int lengthBytes = name.Length * sizeof(char);
        byte[] information = new byte[nameOffset + lengthBytes + IntPtr.Size];
        Buffer.BlockCopy(BitConverter.GetBytes(lengthBytes), 0, information, lengthOffset, sizeof(int));
        Buffer.BlockCopy(name, 0, information, nameOffset, lengthBytes);
        return information;
    }

    /// @purity non-pure
    public static void Move(FileStream file, byte[] information, Func<bool> isExpired = null)
    {
        SafeFileHandle handle = file.SafeFileHandle;
        if (isExpired != null && isExpired()) throw new TimeoutException("The save deadline has passed");
        if (!NativeMethods.SetFileInformationByHandle(handle, FileRenameInfo, information, (uint)information.Length))
            throw new IOException("Cannot give the file the vacant name", new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error()));
    }
}

/// Spec: 5.3.
/// Summary: The class shall read and replace the one opened file, and refuse a file that the path leads to after a folder or the file became a link.
internal sealed class TargetFile
{
    public const int MaxBytes = 5242880;
    private const int ReadTries = 10;
    private const int ReadPauseMs = 50;
    private const int ReplaceTries = 3;
    private const int ReplacePauseMs = 300;
    private const int SaveTurnMs = 10000;
    private const int SaveLimitSeconds = 25;
    // Why: ReplaceFile gives these codes when the target has left its name and the new file has not taken it.
    private const int NewFileNotMoved = unchecked((int)0x80070498);
    private const int OldFileMovedAway = unchecked((int)0x80070499);
    private const int SharingViolation = unchecked((int)0x80070020);
    private readonly string path;
    private readonly string place;
    private readonly List<int> links;
    private readonly Action<string, string, string> replaceFile;
    private readonly Action<int> waitBeforeRetry;
    private readonly Action<FileStream, byte[], Func<bool>> moveTemporary;

    public string Place { get { return place; } }

    private sealed class SaveVersion
    {
        public readonly FileInformation Identity;
        public readonly string Fingerprint;

        /// @purity pure
        public SaveVersion(FileInformation identity, string fingerprint)
        {
            Identity = identity;
            Fingerprint = fingerprint;
        }

        /// @purity pure
        public bool IsSameAs(SaveVersion other)
        {
            return other != null && Identity.IsSameFileAs(other.Identity) && Fingerprint == other.Fingerprint;
        }
    }

    /// Spec: FR-L52.
    /// Why: Separate retry counts for preparation, exchange and verification would multiply the wait of one request.
    private sealed class SaveAttempts
    {
        private readonly Stopwatch clock;
        private readonly TimeSpan limit;
        private readonly Action<int> wait;
        private int retriesLeft = ReplaceTries - 1;

        /// @purity non-pure
        public SaveAttempts(Stopwatch clock, TimeSpan limit, Action<int> wait)
        {
            this.clock = clock;
            this.limit = limit;
            this.wait = wait;
        }

        /// @purity semi-pure-mutable
        public bool IsExpired()
        {
            return clock.Elapsed > limit;
        }

        /// @purity non-pure
        public bool TryAgain()
        {
            if (retriesLeft == 0 || clock.Elapsed + TimeSpan.FromMilliseconds(ReplacePauseMs) > limit) return false;
            retriesLeft--;
            wait(ReplacePauseMs);
            return !IsExpired();
        }

        /// @purity non-pure
        public T RunBeforeDeadline<T>(Func<T> step)
        {
            for (;;)
            {
                RequireTime();
                try { return step(); }
                catch (FileNotFoundException) { throw; }
                catch (DirectoryNotFoundException) { throw; }
                catch (IOException) { if (!TryAgain()) { RequireTime(); throw; } }
                catch (UnauthorizedAccessException) { if (!TryAgain()) { RequireTime(); throw; } }
            }
        }

        /// @purity semi-pure-mutable
        private void RequireTime()
        {
            if (IsExpired()) throw new TimeoutException("The save deadline has passed");
        }

        /// @purity non-pure
        public void DeleteVerifiedFile(FileStream file)
        {
            do
            {
                if (FileChange.TryDelete(file)) return;
            }
            while (TryAgain());
        }
    }

    /// @purity non-pure
    public TargetFile(string path, Action<string, string, string> replaceFile = null, Action<int> waitBeforeRetry = null,
        Action<FileStream, byte[], Func<bool>> moveTemporary = null)
    {
        // Why: The full path has the long names, and a device path keeps a short name as it is.
        this.path = DevicePath.Of(Path.GetFullPath(path));
        this.replaceFile = replaceFile ?? File.Replace;
        this.waitBeforeRetry = waitBeforeRetry ?? Thread.Sleep;
        this.moveTemporary = moveTemporary ?? FileChange.Move;
        links = PathLinks.On(this.path);
        using (var file = new FileStream(this.path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
            place = OpenedPlace.Of(file.SafeFileHandle);
    }

    /// Why: The whole file is read before the answer starts, so a read that fails halfway answers 500 and not a short 200.
    /// @purity semi-pure-mutable
    public Answer Read()
    {
        // Why: The open file keeps writers out, so one reading holds one content.
        try { using (FileStream file = Open()) return ReadFrom(file); }
        catch (IOException error) { if (error.HResult != SharingViolation) throw; }

        using (FileStream file = Open(FileShare.ReadWrite | FileShare.Delete))
        {
            Answer last = ReadFrom(file);
            // Why: A program that holds the file for writing can be in the middle of it. A file that never rests still opens, and the save compares the content with the disk.
            for (int attempt = 1; attempt < ReadTries; attempt++)
            {
                Thread.Sleep(ReadPauseMs);
                Answer next = ReadFrom(file);
                if (IsSameContent(last.Body, next.Body)) return next;
                last = next;
            }
            return last;
        }
    }

    /// @purity non-pure
    private static Answer ReadFrom(FileStream file)
    {
        long length = file.Length;
        if (length > MaxBytes) throw new IOException("Target too large");
        file.Position = 0;
        // Why: A file written in between then shows an older time, not a newer one.
        FileInformation identity = OpenedPlace.InformationOf(file.SafeFileHandle);
        long lastModifiedMs = DateTimeOffset.FromFileTime(identity.LastWriteTicks).ToUnixTimeMilliseconds();
        var bytes = new byte[length];
        for (int at = 0; at < bytes.Length; )
        {
            int count = file.Read(bytes, at, bytes.Length - at);
            if (count == 0) throw new EndOfStreamException();
            at += count;
        }
        return new Answer(200, lastModifiedMs, bytes, identity: identity);
    }

    /// @purity pure
    private static bool IsSameContent(byte[] one, byte[] other)
    {
        if (one.Length != other.Length) return false;
        for (int at = 0; at < one.Length; at++) if (one[at] != other[at]) return false;
        return true;
    }

    /// Spec: FR-L56.
    /// @purity semi-pure-mutable
    public bool CheckIsLink()
    {
        using (FileStream file = Open(FileShare.ReadWrite | FileShare.Delete))
        {
            if (OpenedPlace.InformationOf(file.SafeFileHandle).LinkCount > 1) return true;
        }
        uint? tag = PathLinks.ReadTag(path);
        if (!tag.HasValue) throw new IOException("No file information");
        return PathLinks.IsLinkTag(tag.Value);
    }

    /// Why: The same document can be open in two tabs with a helper each, and both could find the same old content before either replaces it.
    /// @purity non-pure
    /// @param waited - the time from the arrival of the request to this call
    /// @throws FileNotFoundException only when the document itself is gone
    public Answer Save(byte[] newBytes, string baseFingerprint, TimeSpan waited = default(TimeSpan))
    {
        var saveClock = Stopwatch.StartNew();
        using (Mutex turn = TryNewSaveTurn(place))
        {
            // Why: Two PCs have no turn in common either. The fingerprints keep the content of the other side, so a program that never gives the turn back only costs time.
            bool hasTurn = turn != null && TryTake(turn);
            var attempts = new SaveAttempts(saveClock, TimeSpan.FromSeconds(SaveLimitSeconds) - waited, waitBeforeRetry);
            try { return Replace(newBytes, baseFingerprint, attempts); }
            catch (TimeoutException) { return new Answer(500); }
            catch (FileNotFoundException error)
            {
                if (!File.Exists(path)) throw;
                throw new IOException("The new file is gone", error);
            }
            finally { if (hasTurn) turn.ReleaseMutex(); }
        }
    }

    /// @purity non-pure
    private static bool TryTake(Mutex turn)
    {
        try { return turn.WaitOne(SaveTurnMs); }
        catch (AbandonedMutexException) { return true; }
    }

    /// Why: Another user or another session of Windows can have the same file open, so the turn holds for the whole PC.
    /// @purity non-pure
    /// @returns null when another program has the name of the turn and does not share it
    private static Mutex TryNewSaveTurn(string place)
    {
        var access = new MutexSecurity();
        access.AddAccessRule(new MutexAccessRule(
            new SecurityIdentifier(WellKnownSidType.AuthenticatedUserSid, null), MutexRights.Synchronize | MutexRights.Modify, AccessControlType.Allow));
        bool isNew;
        try { return new Mutex(false, "Global\\grsmd-save-" + Fingerprint(Encoding.UTF8.GetBytes(place.ToUpperInvariant())), out isNew, access); }
        catch (UnauthorizedAccessException) { return null; }
        catch (WaitHandleCannotBeOpenedException) { return null; }
    }

    /// @purity semi-pure-mutable
    private string NewSavePath(string extension)
    {
        return Path.Combine(Path.GetDirectoryName(path), ".grsmd-" + Guid.NewGuid().ToString("N") + extension);
    }

    /// @purity non-pure
    private Answer Replace(byte[] newBytes, string baseFingerprint, SaveAttempts attempts)
    {
        string temp = NewSavePath(".tmp");
        string ready = Path.ChangeExtension(temp, ".new");
        string oldPath = Path.ChangeExtension(temp, ".old");
        FileSecurity access = null;
        byte[] inheritedAccess = null;
        SaveVersion original = attempts.RunBeforeDeadline<SaveVersion>(delegate
        {
            using (FileStream target = Open())
            {
                SaveVersion version = ReadTargetVersion(target);
                if (version.Fingerprint == baseFingerprint && CanBeReplaced(version.Identity))
                    access = ReadSaveAccess(target, out inheritedAccess);
                return version;
            }
        });
        if (original.Fingerprint != baseFingerprint) return new Answer(409);
        if (!CanBeReplaced(original.Identity)) return new Answer(500);

        SaveVersion submitted;
        using (FileStream stream = attempts.RunBeforeDeadline<FileStream>(delegate { return CreateSaveTemp(temp, access); }))
        {
            try
            {
                FileInformation identity = OpenedPlace.InformationOf(stream.SafeFileHandle);
                if (!identity.HasIdentity) throw new IOException("The temporary file has no identity");
                submitted = new SaveVersion(identity, Fingerprint(newBytes));
                stream.Write(newBytes, 0, newBytes.Length);
                stream.Flush(true);
                byte[] destination = FileChange.RenameInformation(ready);
                attempts.RunBeforeDeadline<bool>(delegate
                {
                    moveTemporary(stream, destination, attempts.IsExpired);
                    return true;
                });
            }
            catch
            {
                attempts.DeleteVerifiedFile(stream);
                throw;
            }
        }

        bool ownsNew = true;
        bool wasExchanged = false;
        try
        {
            Answer refusal = attempts.RunBeforeDeadline<Answer>(delegate
            {
                using (FileStream target = Open())
                {
                    SaveVersion current = ReadTargetVersion(target);
                    if (!original.IsSameAs(current)) return Difference(original, current);
                    if (!CanBeReplaced(current.Identity)) return new Answer(500);
                }
                wasExchanged = TryExchange(ready, submitted, oldPath, attempts.IsExpired);
                return null;
            });
            if (refusal != null) return refusal;
            ownsNew = false;
        }
        finally
        {
            if (ownsNew) Discard(ready, submitted, attempts);
        }
        return Publish(ready, oldPath, original, submitted, wasExchanged, inheritedAccess, attempts);
    }

    /// @purity pure
    private static Answer Difference(SaveVersion expected, SaveVersion found)
    {
        return new Answer(found != null && found.Fingerprint != expected.Fingerprint ? 409 : 500);
    }

    /// Spec: FR-L52, FR-L53 and FR-L72.
    /// Why: Another program can put a file of its own in the place of the target after the comparison.
    /// @purity non-pure
    /// @param inheritedAccess - the access rules of the target when some can come from the folder, or null
    private Answer Publish(string newPath, string oldPath, SaveVersion original, SaveVersion submitted, bool wasExchanged,
        byte[] inheritedAccess, SaveAttempts attempts)
    {
        if (!wasExchanged)
        {
            if (!TryTakeFreeName(newPath, submitted, attempts, true))
                return RecoverDisplaced(oldPath, original, newPath, submitted, true, attempts);
            // Why: Only the exchange of Windows carries the marks of inheritance over.
            if (inheritedAccess != null) InheritedAccess.TryRestore(path, submitted.Identity, inheritedAccess);
        }

        SaveVersion current = ReadVersionInTries(path, attempts);
        bool isSubmitted = submitted.IsSameAs(current);
        bool isMissing;
        SaveVersion displaced = ReadVersionInTries(oldPath, attempts, out isMissing, isSubmitted ? original : null);
        if (!isSubmitted) return Difference(submitted, current);
        if (displaced == null)
        {
            // Why: Only a move into a vacant name can succeed without displacing a file.
            if (!wasExchanged && isMissing) return new Answer(200, SavedTimeMs(current.Identity));
            return new Answer(500);
        }
        if (!original.IsSameAs(displaced))
        {
            if (original.Fingerprint == displaced.Fingerprint) return new Answer(500);
            return TakeBack(oldPath, displaced, newPath, submitted, attempts);
        }
        return new Answer(200, SavedTimeMs(current.Identity));
    }

    /// Spec: FR-L72.
    /// @purity non-pure
    private Answer TakeBack(string otherPath, SaveVersion other, string newPath, SaveVersion submitted, SaveAttempts attempts)
    {
        // Why: Windows can overwrite a backup name that another owner has taken since the previous exchange.
        string refusedPath = NewSavePath(".old");
        if (!TryRestore(otherPath, other, refusedPath, submitted, attempts))
            return RecoverDisplaced(refusedPath, submitted, newPath, submitted, false, attempts);

        SaveVersion restored = ReadVersionInTries(path, attempts);
        bool isRestored = other.IsSameAs(restored);
        bool isMissing;
        SaveVersion displaced = ReadVersionInTries(refusedPath, attempts, out isMissing, isRestored ? submitted : null);
        if (displaced == null) return new Answer(500);
        if (!isRestored) return Difference(other, restored);
        if (submitted.IsSameAs(displaced)) return new Answer(409);
        if (submitted.Fingerprint == displaced.Fingerprint) return new Answer(500);

        string previousPath = NewSavePath(".old");
        if (!TryRestore(refusedPath, displaced, previousPath, other, attempts))
            return RecoverDisplaced(previousPath, other, newPath, submitted, false, attempts);
        SaveVersion previous = ReadVersionInTries(previousPath, attempts);
        if (!other.IsSameAs(previous)) return Difference(other, previous);
        SaveVersion current = ReadVersionInTries(path, attempts);
        if (!displaced.IsSameAs(current)) return Difference(displaced, current);
        return new Answer(409);
    }

    /// Spec: FR-L52 and FR-L72.
    /// @purity non-pure
    private Answer RecoverDisplaced(string displacedPath, SaveVersion expected, string newPath, SaveVersion submitted,
        bool discardsRefusedSave, SaveAttempts attempts)
    {
        if (File.Exists(path))
        {
            SaveVersion current = ReadVersionInTries(path, attempts);
            if (current == null || attempts.IsExpired()) return new Answer(500);
            if (discardsRefusedSave) Discard(newPath, submitted, attempts);
            if (current.Fingerprint == submitted.Fingerprint) return new Answer(500);
            return Difference(expected, current);
        }
        if (TryTakeFreeName(displacedPath, expected, attempts, expected == submitted))
        {
            if (discardsRefusedSave) Discard(newPath, submitted, attempts);
            return new Answer(500);
        }
        // Why: The page accepts only a .new name for the submitted text.
        if (expected == submitted && !File.Exists(path))
            TryTakeFreeName(displacedPath, submitted, attempts, false, newPath);
        if (submitted.IsSameAs(ReadVersionInTries(newPath, attempts)) && !File.Exists(path))
            return new Answer(500, keptName: Path.GetFileName(newPath));
        return new Answer(500);
    }

    /// @purity non-pure
    /// @returns false when the target has left its name without a completed exchange
    private bool TryExchange(string newPath, SaveVersion expected, string oldPath, Func<bool> isExpired = null)
    {
        if (PathLinks.ReadTag(oldPath).HasValue) throw new InvalidDataException("The backup name is occupied");
        FileInformation identity;
        using (FileStream source = FileChange.Open(newPath, out identity, false))
        {
            if (!expected.IsSameAs(ReadVersion(source, identity))) throw new InvalidDataException("Temporary file differs");
        }
        if (isExpired != null && isExpired()) throw new TimeoutException("The save deadline has passed");
        try
        {
            replaceFile(newPath, path, oldPath);
            return true;
        }
        catch (IOException error)
        {
            if (error.HResult != NewFileNotMoved && error.HResult != OldFileMovedAway) throw;
            return false;
        }
    }

    /// @purity non-pure
    private bool TryRestore(string otherPath, SaveVersion expected, string displacedPath, SaveVersion current, SaveAttempts attempts)
    {
        for (;;)
        {
            try
            {
                using (FileStream target = Open())
                {
                    SaveVersion found = ReadTargetVersion(target);
                    if (!CanBeReplaced(found.Identity) || !current.IsSameAs(found)) return false;
                }
                if (TryExchange(otherPath, expected, displacedPath)) return true;
                break;
            }
            catch (InvalidDataException) { return false; }
            catch (IOException) { if (!attempts.TryAgain()) return false; }
            catch (UnauthorizedAccessException) { if (!attempts.TryAgain()) return false; }
        }
        return TryTakeFreeName(otherPath, expected, attempts);
    }

    /// Why: Cleanup cannot change an answer already decided, and an uncertain file belongs to recovery.
    /// @purity non-pure
    private static void Discard(string path, SaveVersion expected, SaveAttempts attempts)
    {
        do
        {
            try
            {
                FileInformation identity;
                using (FileStream file = FileChange.Open(path, out identity))
                {
                    if (expected.IsSameAs(ReadVersion(file, identity))) attempts.DeleteVerifiedFile(file);
                    return;
                }
            }
            catch (FileNotFoundException) { return; }
            catch (DirectoryNotFoundException) { return; }
            catch (IOException) { if (!attempts.TryAgain()) return; }
            catch (UnauthorizedAccessException) { if (!attempts.TryAgain()) return; }
        }
        while (true);
    }

    /// Why: The submitted text needs protection before Windows runs the exchange and during recovery without an exchange.
    /// @purity semi-pure-mutable
    /// @param inherited - the rules as the target has them when some can come from the folder, or null
    private static FileSecurity ReadSaveAccess(FileStream target, out byte[] inherited)
    {
        inherited = null;
        try
        {
            FileSecurity found = target.GetAccessControl();
            byte[] descriptor = found.GetSecurityDescriptorBinaryForm();
            var access = new FileSecurity();
            access.SetSecurityDescriptorBinaryForm(descriptor, AccessControlSections.Access);
            access.SetAccessRuleProtection(true, true);
            if (!found.AreAccessRulesProtected) inherited = descriptor;
            return access;
        }
        catch (IOException) { return null; }
        catch (UnauthorizedAccessException) { return null; }
        catch (NotSupportedException) { return null; }
    }

    /// @purity non-pure
    private static FileStream CreateSaveTemp(string path, FileSecurity access)
    {
        return new FileStream(path, FileMode.CreateNew, FileSystemRights.Write | FileSystemRights.Delete | FileSystemRights.Synchronize,
            FileShare.None, 4096, FileOptions.None, access);
    }

    /// @purity non-pure
    private bool TryTakeFreeName(string otherPath, SaveVersion expected, SaveAttempts attempts, bool publishesSubmission = false, string recoveryPath = null)
    {
        string vacantPath = recoveryPath ?? path;
        byte[] destination = FileChange.RenameInformation(vacantPath);
        Func<bool> isExpired = null;
        if (publishesSubmission) isExpired = attempts.IsExpired;
        for (;;)
        {
            try
            {
                if (publishesSubmission && attempts.IsExpired()) return false;
                if (PathLinks.HasOther(path, links)) return false;
                FileInformation identity;
                using (FileStream file = FileChange.Open(otherPath, out identity))
                {
                    if (!expected.IsSameAs(ReadVersion(file, identity))) return false;
                    FileChange.Move(file, destination, isExpired);
                    return true;
                }
            }
            catch (TimeoutException) { return false; }
            catch (IOException) { if (File.Exists(vacantPath) || !attempts.TryAgain()) return false; }
            catch (UnauthorizedAccessException) { if (File.Exists(vacantPath) || !attempts.TryAgain()) return false; }
        }
    }

    /// Why: A folder or the file itself can become a link after the start, and the path then leads to another file.
    /// @purity semi-pure-mutable
    private FileStream Open(FileShare sharing = FileShare.Read | FileShare.Delete)
    {
        if (PathLinks.HasOther(path, links)) throw new IOException("The path leads to another place");
        var file = new FileStream(path, FileMode.Open, FileAccess.Read, sharing);
        bool isSamePlace = false;
        try
        {
            isSamePlace = string.Equals(OpenedPlace.Of(file.SafeFileHandle), place, StringComparison.OrdinalIgnoreCase);
            if (!isSamePlace) throw new IOException("The path leads to another place");
            return file;
        }
        finally
        {
            if (!isSamePlace) file.Dispose();
        }
    }

    /// Why: A replacement would cut a hard link that came after the start.
    /// @purity pure
    private static bool CanBeReplaced(FileInformation information)
    {
        return information.LinkCount <= 1 && ((FileAttributes)information.Attributes & FileAttributes.ReadOnly) == 0;
    }

    /// Why: The content is safe on the disk by then, so a missing time must not look like a failed save.
    /// @purity pure
    private static long? SavedTimeMs(FileInformation identity)
    {
        try { return DateTimeOffset.FromFileTime(identity.LastWriteTicks).ToUnixTimeMilliseconds(); }
        catch (ArgumentOutOfRangeException) { return null; }
    }

    /// @purity non-pure
    private static SaveVersion ReadTargetVersion(FileStream file)
    {
        FileInformation identity = OpenedPlace.InformationOf(file.SafeFileHandle);
        return ReadVersion(file, identity);
    }

    /// @purity non-pure
    private static SaveVersion ReadVersion(FileStream file, FileInformation identity)
    {
        if (!identity.HasIdentity) throw new IOException("The save file has no identity");
        return new SaveVersion(identity, Fingerprint(file));
    }

    /// @purity non-pure
    private static SaveVersion ReadVersionInTries(string path, SaveAttempts attempts)
    {
        bool isMissing;
        return ReadVersionInTries(path, attempts, out isMissing, null);
    }

    /// Why: A readable backup can be held against deletion. The save result depends on the comparison alone.
    /// @purity non-pure
    private static SaveVersion ReadVersionInTries(string path, SaveAttempts attempts, out bool isMissing, SaveVersion discard)
    {
        isMissing = true;
        bool requestsDeletion = discard != null;
        for (;;)
        {
            try
            {
                FileInformation identity;
                using (FileStream file = FileChange.Open(path, out identity, requestsDeletion))
                {
                    isMissing = false;
                    SaveVersion found = ReadVersion(file, identity);
                    if (requestsDeletion && discard.IsSameAs(found)) attempts.DeleteVerifiedFile(file);
                    return found;
                }
            }
            catch (FileNotFoundException)
            {
                if (!attempts.TryAgain()) return null;
                continue;
            }
            catch (IOException) { isMissing = false; }
            catch (UnauthorizedAccessException) { isMissing = false; }
            if (attempts.TryAgain()) continue;
            if (!requestsDeletion) return null;
            requestsDeletion = false;
        }
    }

    /// @purity non-pure
    private static string Fingerprint(Stream stream)
    {
        using (SHA256 sha = SHA256.Create()) return Hex.Of(sha.ComputeHash(stream));
    }

    /// @purity pure
    private static string Fingerprint(byte[] bytes)
    {
        using (SHA256 sha = SHA256.Create()) return Hex.Of(sha.ComputeHash(bytes));
    }
}

/// Summary: The class shall tell that a linked file is none that the page may open this way.
internal sealed class LinkRefused : Exception { }

/// Spec: FR-L77.
/// Summary: The class shall hold the folders whose files are too many or too important to open by links.
internal sealed class WideFolders
{
    public readonly string HomePath;
    public readonly string[] SystemPaths;

    /// @purity pure
    public WideFolders(string homePath, string[] systemPaths)
    {
        HomePath = homePath;
        SystemPaths = systemPaths;
    }

    /// @purity semi-pure-immutable
    public static WideFolders OfThisPc()
    {
        var systems = new[] { Environment.SpecialFolder.Windows, Environment.SpecialFolder.ProgramFiles, Environment.SpecialFolder.ProgramFilesX86 };
        return new WideFolders(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
            Array.FindAll(Array.ConvertAll(systems, Environment.GetFolderPath), delegate(string path) { return path.Length > 0; }));
    }
}

/// Spec: FR-L75 to FR-L77.
/// Summary: The class shall find a linked document in the folder of the document that the user opened, or below it.
/// Why: The place that Windows reports for the opened file decides, so no other name, no short name and no link leads out of the folder.
internal sealed class LinkedFolder
{
    private const uint ReadAttributes = 0x80;
    private const uint OpensFolder = 0x02000000;

    private static readonly Encoding StrictUtf8 = new UTF8Encoding(false, true);
    private static readonly Regex ReservedName = new Regex(@"\A(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(COM|LPT)[0-9\u00B9\u00B2\u00B3]) *(\.|\z)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    private static readonly Regex PlainName = new Regex(@"\A[^\x00-\x1F<>:""/\\|?*]*[^\x00-\x1F<>:""/\\|?*. ]\z");
    private static readonly Regex DocumentName = new Regex(@"\.(md|markdown)\z", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    private readonly string path;
    private readonly string place;
    private readonly FileInformation identity;
    private readonly List<int> links;
    private readonly Func<WideFolders> readWideFolders;

    /// @purity non-pure
    public LinkedFolder(string path, TargetFile opened, Func<WideFolders> readWideFolders = null)
    {
        this.path = path;
        this.readWideFolders = readWideFolders ?? WideFolders.OfThisPc;
        links = PathLinks.On(DevicePath.Of(path));
        using (SafeFileHandle folder = OpenFolder(path))
        {
            place = PlaceOf(folder);
            identity = OpenedPlace.InformationOf(folder);
        }
        if (!IsSamePlace(ParentOf(opened.Place), place)) throw new IOException("The file is in another folder");
    }

    /// Summary: The method shall read the names on the way from the folder to the file from the body of a request.
    /// @purity pure
    public static string[] NamesOf(byte[] request)
    {
        string[] names;
        try { names = StrictUtf8.GetString(request).Split('/'); }
        catch (DecoderFallbackException) { throw new LinkRefused(); }
        if (!Array.TrueForAll(names, IsPlainName) || !DocumentName.IsMatch(names[names.Length - 1])) throw new LinkRefused();
        return names;
    }

    /// @purity pure
    public static bool IsPlainName(string name)
    {
        return PlainName.IsMatch(name) && !ReservedName.IsMatch(name);
    }

    /// Summary: The method shall return the path of a linked file in the form in which the user gave the path of the opened file.
    /// @purity semi-pure-immutable
    public string PathOf(string[] names)
    {
        return Path.Combine(path, string.Join("\\", names));
    }

    /// Consistency: The folder stays open from the comparison of its identity to the end of the comparison of the places.
    /// @purity semi-pure-mutable
    /// @throws FileNotFoundException or DirectoryNotFoundException for a file that is not there, and LinkRefused for one that the page may not open
    public TargetFile Take(string[] names)
    {
        if (PathLinks.HasOther(DevicePath.Of(PathOf(names)), links)) throw new LinkRefused();
        using (SafeFileHandle folder = OpenFolder(path))
        {
            if (!OpenedPlace.InformationOf(folder).IsSameFileAs(identity) || IsTooWide()) throw new LinkRefused();
            var target = new TargetFile(PathOf(names));
            if (!IsSamePlace(target.Place, place + "\\" + string.Join("\\", names)) || !IsSamePlace(PlaceOf(folder), place)) throw new LinkRefused();
            return target;
        }
    }

    /// Spec: FR-L77.
    /// Why: The names of these folders differ from PC to PC and a share gives them others, so the identities are compared.
    /// @purity semi-pure-mutable
    private bool IsTooWide()
    {
        if (IsSamePlace(OpenedPlace.VolumeOf(place), place)) return true;
        WideFolders wide = readWideFolders();
        string homePlace;
        using (SafeFileHandle home = OpenFolder(wide.HomePath)) homePlace = PlaceOf(home);
        return IsAtOrBelow(homePlace, identity) || Array.Exists(wide.SystemPaths, delegate(string system)
        {
            FileInformation? top = TryReadIdentity(system);
            return top.HasValue && IsAtOrBelow(place, top.Value);
        });
    }

    /// @purity semi-pure-mutable
    private static bool IsAtOrBelow(string place, FileInformation top)
    {
        string volume = OpenedPlace.VolumeOf(place);
        for (string at = place; at.Length > volume.Length; at = ParentOf(at))
        {
            FileInformation? found = TryReadIdentity(at);
            if (found.HasValue && found.Value.IsSameFileAs(top)) return true;
        }
        return false;
    }

    /// Why: A folder on the way can refuse to be opened, and is then none of the folders that every user can open.
    /// @purity semi-pure-mutable
    private static FileInformation? TryReadIdentity(string path)
    {
        try { using (SafeFileHandle folder = OpenFolder(path)) return OpenedPlace.InformationOf(folder); }
        catch (IOException) { return null; }
    }

    /// @purity non-pure
    private static SafeFileHandle OpenFolder(string path)
    {
        SafeFileHandle folder = NativeMethods.CreateFile(DevicePath.Of(path), ReadAttributes, FileShare.ReadWrite | FileShare.Delete, IntPtr.Zero,
            FileMode.Open, OpensFolder, IntPtr.Zero);
        if (!folder.IsInvalid) return folder;
        folder.Dispose();
        throw new IOException("The folder cannot be opened");
    }

    /// @purity semi-pure-mutable
    private static string PlaceOf(SafeFileHandle folder)
    {
        return OpenedPlace.Of(folder).TrimEnd('\\');
    }

    /// @purity pure
    private static string ParentOf(string place)
    {
        return place.Substring(0, place.LastIndexOf('\\'));
    }

    /// @purity pure
    private static bool IsSamePlace(string one, string other)
    {
        return string.Equals(one, other, StringComparison.OrdinalIgnoreCase);
    }

}

internal static class Hex
{
    /// @purity pure
    public static string Of(byte[] bytes)
    {
        return BitConverter.ToString(bytes).Replace("-", "").ToLowerInvariant();
    }
}

internal sealed class Connection
{
    public TcpClient Client;
    public NetworkStream Stream;
    public HelperTimer Timer;
    public StateMachine<ConnectionState, ConnectionTrigger, ConnectionEffect> Machine;
    public Dictionary<string, string> Head;
    public string Method;
    public string Route;
    public string Origin;
    public bool IsAllowed;
    public byte[] Body;
    public int BodySize;
    public volatile Stopwatch SinceRequest;
    public Answer Answer;
}

/// Spec: 5.1 and 5.3.
internal sealed class SaveServer : IDisposable
{
    private const int MaxHeadBytes = 16384;
    private const int MaxConnections = 32;
    private const int RequestSeconds = 30;
    private const int LargeBytes = 85000;
    private const string ReadRoute = "/read";
    // Why: The longest path of Windows has 32767 characters, and each takes at most 3 bytes.
    private const int MaxLinkBytes = 98301;
    private const int CopyRetrySeconds = 5;
    private const int LinkEndGraceSeconds = 5;

    private static readonly Encoding Latin1 = Encoding.GetEncoding(28591);
    private static readonly Regex Sha256Hex = new Regex(@"\A[0-9a-f]{64}\z");

    private readonly WrittenCopy writtenCopy;
    private readonly TargetFile target;
    private readonly Func<byte[], string> openLinked;
    private readonly TcpListener listener = new TcpListener(IPAddress.Loopback, 0);
    private Task<TcpClient> pendingClient;
    private readonly List<Connection> connections = new List<Connection>();
    private readonly List<Task> changes = new List<Task>();
    private readonly EventDispatcher events = new EventDispatcher();
    private readonly StateMachine<HelperState, HelperTrigger, HelperEffect> helper;
    private readonly StateMachine<CopyState, CopyTrigger, CopyEffect> copy;
    private readonly HelperTimer keepTimer;
    private readonly HelperTimer graceTimer;
    private readonly HelperTimer retryTimer;
    private readonly string host;
    private readonly int port;
    private readonly string key;
    private readonly string proof;

    /// @purity non-pure
    /// @param openLinked - opens the linked file of a request and returns the address of its page
    public SaveServer(TargetFile target, WrittenCopy writtenCopy, int keepSeconds, Func<byte[], string> openLinked)
    {
        this.target = target;
        this.openLinked = openLinked;
        this.writtenCopy = writtenCopy;
        helper = new StateMachine<HelperState, HelperTrigger, HelperEffect>(StateTables.Helper, HelperState.AwaitingPage, Perform, IsTrue);
        copy = new StateMachine<CopyState, CopyTrigger, CopyEffect>(StateTables.Copy, CopyState.Kept, Perform);
        keepTimer = events.NewTimer(keepSeconds, delegate { helper.Take(HelperTrigger.KeepTimeExpired); });
        graceTimer = events.NewTimer(LinkEndGraceSeconds, delegate { helper.Take(HelperTrigger.GraceTimeExpired); });
        retryTimer = events.NewTimer(CopyRetrySeconds, delegate { copy.Take(CopyTrigger.RetryTimeExpired); });
        key = NewKey();
        proof = NewKey();
        listener.ExclusiveAddressUse = true;
        listener.Start();
        port = ((IPEndPoint)listener.LocalEndpoint).Port;
        host = "127.0.0.1:" + port.ToString(CultureInfo.InvariantCulture);
    }

    /// @purity semi-pure-immutable
    public string PageOrigin { get { return "http://" + host; } }

    /// Why: The port can belong to another program after this one has ended, and only this one can answer with the proof.
    /// @purity semi-pure-immutable
    public string LinkAttributes
    {
        get { return " data-link-port=\"" + port.ToString(CultureInfo.InvariantCulture) + "\" data-link-key=\"" + key + "\" data-link-proof=\"" + proof + "\""; }
    }

    /// Why: A replacement of the file must come to its end, also when a fault ends the helper.
    /// @purity non-pure
    public void Dispose()
    {
        listener.Stop();
        TcpClient pending = TakeAcceptedClient();
        if (pending != null) pending.Close();
        foreach (Connection connection in connections) connection.Client.Close();
        Task.WaitAll(changes.ToArray());
    }

    /// Why: The opening side deletes the copy when the browser does not start, so the server owns the copy only from here on.
    /// @purity non-pure
    public void Run()
    {
        keepTimer.Start();
        AcceptClient();
        events.RunUntil(IsEnded);
    }

    /// @purity semi-pure-mutable
    private bool IsEnded() { return helper.CurrentState == HelperState.Ended; }

    /// @purity semi-pure-mutable
    private bool IsTrue(Guard guard)
    {
        switch (guard)
        {
            case Guard.HasOtherLink: return connections.Exists(IsLinked);
            case Guard.HasOpenAnswer: return connections.Exists(OwesAnswer);
            default: throw new ArgumentOutOfRangeException("guard");
        }
    }

    /// @purity semi-pure-mutable
    private static bool IsLinked(Connection connection)
    {
        return connection.Machine.CurrentState == ConnectionState.Linked;
    }

    /// Why: A connection that sent no whole request yet never keeps the helper, because a browser opens some that it never uses.
    /// Why: A read can wait for a share that does not answer. Without a page nobody needs it, and it changes nothing.
    /// @purity semi-pure-mutable
    private static bool OwesAnswer(Connection connection)
    {
        switch (connection.Machine.CurrentState)
        {
            case ConnectionState.Receiving:
                return connection.SinceRequest != null
                    && !(connection.IsAllowed && connection.Method == "GET" && connection.Route == ReadRoute);
            case ConnectionState.Working: return connection.Route != ReadRoute;
            case ConnectionState.Answering:
            case ConnectionState.Linking: return true;
            default: return false;
        }
    }

    /// @purity non-pure
    private void Perform(HelperEffect effect)
    {
        switch (effect)
        {
            case HelperEffect.StartGraceTimer: graceTimer.Start(); break;
            case HelperEffect.StopGraceTimer: graceTimer.Stop(); break;
            case HelperEffect.RequestCopyDeletion: events.Raise(delegate { copy.Take(CopyTrigger.DeletionRequested); }); break;
            default: throw new ArgumentOutOfRangeException("effect");
        }
    }

    /// @purity non-pure
    private void Perform(CopyEffect effect)
    {
        switch (effect)
        {
            case CopyEffect.DeleteCopy:
                // Why: A scanner can keep the deletion waiting, and the page can save meanwhile.
                Task.Run(delegate
                {
                    CopyTrigger outcome = writtenCopy.TryDelete() ? CopyTrigger.CopyDeleted : CopyTrigger.DeletionFailed;
                    events.Post(delegate { copy.Take(outcome); });
                });
                break;
            case CopyEffect.StartRetryTimer: retryTimer.Start(); break;
            default: throw new ArgumentOutOfRangeException("effect");
        }
    }

    /// @purity non-pure
    private void Perform(Connection connection, ConnectionEffect effect)
    {
        switch (effect)
        {
            case ConnectionEffect.StartRequestTimer: connection.Timer.Start(); break;
            case ConnectionEffect.StopRequestTimer: connection.Timer.Stop(); break;
            case ConnectionEffect.ReadTarget: StartFileWork(connection, target.Read); break;
            case ConnectionEffect.SaveTarget:
                byte[] newBytes = connection.Body;
                string baseFingerprint = Header(connection, "X-Grsmd-Base");
                Stopwatch sinceRequest = connection.SinceRequest;
                StartFileWork(connection, delegate { return target.Save(newBytes, baseFingerprint, sinceRequest.Elapsed); });
                break;
            case ConnectionEffect.OpenLinked:
                byte[] request = connection.Body;
                StartFileWork(connection, delegate { return new Answer(200, null, Encoding.ASCII.GetBytes(openLinked(request))); });
                break;
            case ConnectionEffect.SendAnswer: SendAnswer(connection); break;
            case ConnectionEffect.WatchLink: WatchLink(connection); break;
            case ConnectionEffect.CloseConnection: Close(connection); break;
            case ConnectionEffect.TellLinkOpened: events.Raise(delegate { helper.Take(HelperTrigger.LinkOpened); }); break;
            case ConnectionEffect.TellLinkClosed: events.Raise(delegate { helper.Take(HelperTrigger.LinkClosed); }); break;
            case ConnectionEffect.TellAnswerEnded: events.Raise(delegate { helper.Take(HelperTrigger.AnswerEnded); }); break;
            default: throw new ArgumentOutOfRangeException("effect");
        }
    }

    /// @purity non-pure
    private void Post(Connection connection, ConnectionTrigger trigger)
    {
        events.Post(delegate { connection.Machine.Take(trigger); });
    }

    /// Spec: FR-L80.
    /// Why: The next acceptance must wait for the dispatcher's decision about this client.
    /// @purity non-pure
    private void AcceptClient()
    {
        pendingClient = listener.AcceptTcpClientAsync();
        pendingClient.ConfigureAwait(false).GetAwaiter().OnCompleted(delegate { events.Post(AdmitNext); });
    }

    /// @purity non-pure
    private TcpClient TakeAcceptedClient()
    {
        Task<TcpClient> acceptance = pendingClient;
        pendingClient = null;
        if (acceptance == null) return null;
        try { return acceptance.GetAwaiter().GetResult(); }
        catch (SocketException) { return null; }
        catch (InvalidOperationException) { return null; }
    }

    /// @purity non-pure
    private void AdmitNext()
    {
        TcpClient client = TakeAcceptedClient();
        if (client != null) Admit(client);
        AcceptClient();
    }

    /// @purity non-pure
    private void Admit(TcpClient client)
    {
        if (!client.Connected || (connections.Count >= MaxConnections && !TryMakeRoom())) { client.Close(); return; }
        var connection = new Connection { Client = client, Stream = client.GetStream() };
        connection.Machine = new StateMachine<ConnectionState, ConnectionTrigger, ConnectionEffect>(
            StateTables.Connection, ConnectionState.Receiving, delegate(ConnectionEffect effect) { Perform(connection, effect); },
            delegate(Guard guard) { return guard == Guard.HasWholeRequest && connection.SinceRequest != null; });
        connection.Timer = events.NewTimer(RequestSeconds, delegate { connection.Machine.Take(ConnectionTrigger.RequestTimeExpired); });
        connections.Add(connection);
        connection.Timer.Start();
        Receive(connection);
    }

    /// Why: A page sends its whole request at once, so the connection that is silent for the longest time is the one that nobody needs.
    /// @purity non-pure
    private bool TryMakeRoom()
    {
        foreach (Connection connection in connections)
        {
            lock (connection)
            {
                if (connection.Machine.CurrentState != ConnectionState.Receiving || connection.SinceRequest != null) continue;
                connection.Machine.Take(ConnectionTrigger.ConnectionLost);
                return true;
            }
        }
        return false;
    }

    /// @purity non-pure
    private void Close(Connection connection)
    {
        bool isLarge = (connection.Body != null && connection.Body.Length >= LargeBytes)
            || (connection.Answer != null && connection.Answer.Body.Length >= LargeBytes);
        connection.Client.Close();
        connections.Remove(connection);
        events.Remove(connection.Timer);
        connection.Body = null;
        connection.Answer = null;
        if (isLarge) GiveBackMemory();
    }

    /// Why: An idle helper can outlive a large save by hours.
    /// @purity non-pure
    public static void GiveBackMemory()
    {
        GCSettings.LargeObjectHeapCompactionMode = GCLargeObjectHeapCompactionMode.CompactOnce;
        GC.Collect();
    }

    /// @purity non-pure
    private async void Receive(Connection connection)
    {
        ConnectionTrigger outcome;
        try { outcome = await ReadRequest(connection).ConfigureAwait(false); }
        catch (InvalidDataException) { outcome = ConnectionTrigger.RequestMalformed; }
        catch (Exception) { outcome = ConnectionTrigger.ConnectionLost; }
        Post(connection, outcome);
    }

    /// @purity non-pure
    private async Task<ConnectionTrigger> ReadRequest(Connection connection)
    {
        NetworkStream stream = connection.Stream;
        var bytes = new byte[MaxHeadBytes];
        int count = 0;
        int end;
        do
        {
            if (count == bytes.Length) throw new InvalidDataException("Header too long");
            int size = await stream.ReadAsync(bytes, count, bytes.Length - count).ConfigureAwait(false);
            if (size == 0) return ConnectionTrigger.ConnectionLost;
            count += size;
            end = HeadEnd(bytes, count);
        }
        while (end < 0);

        var sinceRequest = Stopwatch.StartNew();
        ParseHead(connection, Latin1.GetString(bytes, 0, end));
        int bodyCount = count - end - 4;
        if (bodyCount > connection.BodySize) throw new InvalidDataException("Extra request bytes");
        if (connection.Body != null) Buffer.BlockCopy(bytes, end + 4, connection.Body, 0, bodyCount);
        while (bodyCount < connection.BodySize)
        {
            // Why: Closing with unread bytes would reset the connection before the page reads the 403, so the body of a refused request is read too.
            bool isKept = connection.Body != null;
            int left = connection.BodySize - bodyCount;
            int size = await stream.ReadAsync(isKept ? connection.Body : bytes, isKept ? bodyCount : 0, isKept ? left : Math.Min(left, bytes.Length)).ConfigureAwait(false);
            if (size == 0) return ConnectionTrigger.ConnectionLost;
            sinceRequest.Restart();
            bodyCount += size;
        }
        // Why: A timer or an admission can run before the dispatcher takes this request.
        lock (connection) connection.SinceRequest = sinceRequest;
        return Decide(connection);
    }

    /// Spec: 5.3.
    /// @purity non-pure
    private ConnectionTrigger Decide(Connection connection)
    {
        if (!connection.IsAllowed) connection.Answer = new Answer(403);
        else if (connection.Method == "OPTIONS") connection.Answer = new Answer(204);
        else if (connection.Route == ReadRoute) return ConnectionTrigger.ReadRequested;
        else if (connection.Route == "/write") return ConnectionTrigger.WriteRequested;
        else if (connection.Route == "/open") return ConnectionTrigger.LinkedOpeningRequested;
        else
        {
            connection.Answer = new Answer(200, null, Encoding.ASCII.GetBytes(proof), true);
            return ConnectionTrigger.LinkRequested;
        }
        return ConnectionTrigger.RequestAnswerable;
    }

    /// @purity non-pure
    private void StartFileWork(Connection connection, Func<Answer> work)
    {
        Task task = Task.Run(delegate
        {
            try { connection.Answer = work(); }
            catch (Exception error) { connection.Answer = new Answer(ErrorStatus(error)); }
            Post(connection, ConnectionTrigger.FileWorkFinished);
        });
        changes.RemoveAll(IsCompleted);
        if (connection.Route != ReadRoute) changes.Add(task);
    }

    /// @purity semi-pure-mutable
    private static bool IsCompleted(Task task) { return task.IsCompleted; }

    /// @purity pure
    private static int ErrorStatus(Exception error)
    {
        if (error is LinkRefused) return 403;
        return error is FileNotFoundException || error is DirectoryNotFoundException ? 404 : 500;
    }

    /// @purity non-pure
    private async void SendAnswer(Connection connection)
    {
        ConnectionTrigger outcome = ConnectionTrigger.AnswerSent;
        try
        {
            Answer answer = connection.Answer;
            // Why: A page that has no key learns no more from the answer than that there is one.
            byte[] head = HeadOf(answer, connection.IsAllowed ? connection.Origin : "");
            await connection.Stream.WriteAsync(head, 0, head.Length).ConfigureAwait(false);
            await connection.Stream.WriteAsync(answer.Body, 0, answer.Body.Length).ConfigureAwait(false);
        }
        catch (Exception) { outcome = ConnectionTrigger.ConnectionLost; }
        Post(connection, outcome);
    }

    /// @purity non-pure
    private async void WatchLink(Connection connection)
    {
        var bytes = new byte[256];
        try { while (await connection.Stream.ReadAsync(bytes, 0, bytes.Length).ConfigureAwait(false) > 0) { } }
        catch (Exception) { } // Why: A broken link is a closed link.
        Post(connection, ConnectionTrigger.ConnectionLost);
    }

    /// @purity pure
    private static int HeadEnd(byte[] bytes, int count)
    {
        for (int i = 0; i + 3 < count; i++)
        {
            if (bytes[i] == 13 && bytes[i + 1] == 10 && bytes[i + 2] == 13 && bytes[i + 3] == 10) return i;
        }
        return -1;
    }

    /// @purity non-pure
    private void ParseHead(Connection connection, string text)
    {
        string[] rows = text.Split(new string[] { "\r\n" }, StringSplitOptions.None);
        string[] first = rows[0].Split(' ');
        if (first.Length != 3 || (first[2] != "HTTP/1.1" && first[2] != "HTTP/1.0"))
            throw new InvalidDataException("Invalid request line");

        Dictionary<string, string> head = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        for (int i = 1; i < rows.Length; i++)
        {
            int colon = rows[i].IndexOf(':');
            if (colon <= 0 || char.IsWhiteSpace(rows[i][0]) || char.IsWhiteSpace(rows[i][colon - 1]))
                throw new InvalidDataException("Invalid header");
            string name = rows[i].Substring(0, colon);
            if (head.ContainsKey(name)) throw new InvalidDataException("Header given twice");
            head.Add(name, rows[i].Substring(colon + 1).Trim());
        }
        if (head.ContainsKey("Transfer-Encoding")) throw new InvalidDataException("Unsupported framing");

        int size = 0;
        string length;
        bool hasLength = head.TryGetValue("Content-Length", out length);
        if (hasLength && !int.TryParse(length, NumberStyles.None, CultureInfo.InvariantCulture, out size))
            throw new InvalidDataException("Invalid length");
        // Why: Without a length the body would count as empty, and the save would empty the file.
        if (!hasLength && first[0] == "POST") throw new InvalidDataException("No length");
        if (size > TargetFile.MaxBytes) throw new InvalidDataException("Request too large");

        connection.Head = head;
        connection.Method = first[0];
        connection.Route = first[1];
        connection.Origin = Header(connection, "Origin");
        connection.BodySize = size;
        connection.IsAllowed = IsAllowed(connection);
        if (connection.IsAllowed && connection.Method == "POST") connection.Body = new byte[size];
    }

    /// @purity pure
    private static string RouteMethod(string route)
    {
        switch (route)
        {
            case "/link":
            case ReadRoute: return "GET";
            case "/open":
            case "/write": return "POST";
            default: return null;
        }
    }

    /// @purity pure
    private static string Header(Connection connection, string name)
    {
        string value;
        return connection.Head.TryGetValue(name, out value) ? value : "";
    }

    /// @purity pure
    private static bool IsLocalOrigin(string origin)
    {
        return origin == "null" || origin == "file://";
    }

    /// Spec: 5.3.
    /// @purity semi-pure-immutable
    private bool IsAllowed(Connection connection)
    {
        string method = RouteMethod(connection.Route);
        if (method == null || !IsLocalOrigin(connection.Origin) || Header(connection, "Host") != host) return false;
        if (connection.Method == "OPTIONS") return connection.BodySize == 0;
        if (connection.Method != method || !IsSameKey(Header(connection, "X-Grsmd-Key"), key)) return false;
        if (method == "GET") return connection.BodySize == 0;
        if (connection.Route == "/open") return connection.BodySize > 0 && connection.BodySize <= MaxLinkBytes;
        return Sha256Hex.IsMatch(Header(connection, "X-Grsmd-Base"));
    }

    /// Why: Each character of a candidate key of the right length takes part in the comparison.
    /// @purity pure
    private static bool IsSameKey(string candidate, string expected)
    {
        if (candidate.Length != expected.Length) return false;
        int diff = 0;
        for (int i = 0; i < expected.Length; i++) diff |= candidate[i] ^ expected[i];
        return diff == 0;
    }

    /// Why: A browser writes this text to its console, and the names of HttpStatusCode have no spaces.
    /// @purity pure
    private static string ReasonOf(int status)
    {
        switch (status)
        {
            case 200: return "OK";
            case 204: return "No Content";
            case 403: return "Forbidden";
            case 404: return "Not Found";
            case 409: return "Conflict";
            default: return "Internal Server Error";
        }
    }

    /// @purity pure
    private static byte[] HeadOf(Answer answer, string origin)
    {
        var head = new StringBuilder();
        head.Append("HTTP/1.1 ").Append(answer.Status.ToString(CultureInfo.InvariantCulture));
        head.Append(' ').Append(ReasonOf(answer.Status)).Append("\r\n");
        head.Append("Cache-Control: no-store\r\nContent-Type: application/octet-stream\r\nX-Content-Type-Options: nosniff\r\n");
        if (IsLocalOrigin(origin))
        {
            head.Append("Access-Control-Allow-Origin: ").Append(origin).Append("\r\n");
            head.Append("Access-Control-Expose-Headers: X-Grsmd-Last-Modified, X-Grsmd-Kept-In\r\n");
        }
        if (answer.Status == 204)
        {
            head.Append("Access-Control-Allow-Methods: GET, POST\r\n");
            head.Append("Access-Control-Allow-Headers: X-Grsmd-Key, X-Grsmd-Base\r\n");
        }
        if (answer.LastModifiedMs.HasValue)
            head.Append("X-Grsmd-Last-Modified: ").Append(answer.LastModifiedMs.Value.ToString(CultureInfo.InvariantCulture)).Append("\r\n");
        if (answer.KeptName != null) head.Append("X-Grsmd-Kept-In: ").Append(answer.KeptName).Append("\r\n");
        if (!answer.IsLink && answer.Status != 204)
            head.Append("Content-Length: ").Append(answer.Body.Length.ToString(CultureInfo.InvariantCulture)).Append("\r\n");
        head.Append("Connection: close\r\n\r\n");
        return Latin1.GetBytes(head.ToString());
    }

    /// @purity semi-pure-mutable
    private static string NewKey()
    {
        byte[] bytes = new byte[32];
        using (RandomNumberGenerator random = RandomNumberGenerator.Create()) random.GetBytes(bytes);
        return Hex.Of(bytes);
    }
}

/// Summary: The class shall carry an error of 5.2 to the end of the run.
internal sealed class LaunchFailure : Exception
{
    /// @purity pure
    public LaunchFailure(string message) : base(message) { }

    /// Spec: FR-L19.
    /// @purity pure
    public static LaunchFailure MissingPage(string path)
    {
        return new LaunchFailure("GRSMD.html not found: " + path + ". Put it back, or run Register-Grsmd.ps1 again from its new folder.");
    }

    /// Why: The text of Windows ends with the full stop of its language, and the message goes on after it.
    /// @purity pure
    public static string ReasonOf(Exception error)
    {
        return error.GetBaseException().Message.Trim().TrimEnd('.', '\u3002');
    }
}

/// Spec: 5.1 and FR-L66.
internal sealed class LaunchOrder
{
    private const int DefaultKeepSeconds = 30;
    private const int MaxKeepSeconds = 3600;
    private const string GrsmdName = "GRSMD.html";

    private static readonly Regex Hex32 = new Regex(@"\A[0-9a-f]{32}\z");
    private static readonly Regex DroppedEnd = new Regex(@"(\A|[\\/])[^\\/]*[^\\/.][^\\/]*\.([\\/]|\z)| \z");
    private static readonly string[] BrowserNames = { "Default", "Edge", "Chrome", "Firefox" };

    public string TargetPath { get; private set; }
    public string GrsmdPath { get; private set; }
    public string BrowserName { get; private set; }
    public int KeepSeconds { get; private set; }
    public bool StartsBrowser { get; private set; }

    /// @purity non-pure
    private LaunchOrder()
    {
        BrowserName = BrowserNames[0];
        KeepSeconds = DefaultKeepSeconds;
        StartsBrowser = true;
    }

    /// Summary: The method shall return the order for a file that a page opens, which starts no browser because the page opens the tab.
    /// @purity semi-pure-immutable
    public LaunchOrder ForLinked(string targetPath)
    {
        return new LaunchOrder { TargetPath = targetPath, GrsmdPath = GrsmdPath, KeepSeconds = KeepSeconds, StartsBrowser = false };
    }

    /// Why: The caller is told of a wrong command line too, so its two answers are read before the rest.
    /// @purity pure
    public static string ReportIdOf(string[] args)
    {
        int at = Array.FindIndex(args, delegate(string arg) { return IsName(arg, "-ReportId"); });
        return at >= 0 && at + 1 < args.Length && Hex32.IsMatch(args[at + 1]) ? args[at + 1] : null;
    }

    /// @purity pure
    public static bool HasNoStart(string[] args)
    {
        return Array.Exists(args, delegate(string arg) { return IsName(arg, "-NoStart"); });
    }

    /// @purity pure
    public static bool IsSelfCheck(string[] args)
    {
        return args.Length == 1 && IsName(args[0], "-SelfCheck");
    }

    /// @purity semi-pure-mutable
    public static LaunchOrder Read(string[] args)
    {
        var order = new LaunchOrder();
        for (int at = 0; at < args.Length; at++)
        {
            if (IsName(args[at], "-NoStart")) order.StartsBrowser = false;
            else if (IsName(args[at], "-Path")) order.TakeTarget(ValueAfter(args, ref at));
            else if (IsName(args[at], "-GrsmdPath")) order.GrsmdPath = Path.GetFullPath(ValueAfter(args, ref at));
            else if (IsName(args[at], "-Browser")) order.BrowserName = BrowserNameOf(ValueAfter(args, ref at));
            else if (IsName(args[at], "-KeepSeconds")) order.KeepSeconds = KeepSecondsOf(ValueAfter(args, ref at));
            else if (IsName(args[at], "-ReportId")) ValueAfter(args, ref at);
            else if (args[at].StartsWith("-", StringComparison.Ordinal)) throw WrongArgument(args[at]);
            else order.TakeTarget(args[at]);
        }
        if (order.TargetPath == null) throw WrongArgument("-Path is missing");
        if (order.GrsmdPath == null) order.GrsmdPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, GrsmdName);
        return order;
    }

    /// @purity non-pure
    private void TakeTarget(string path)
    {
        if (TargetPath != null) throw WrongArgument(path);
        if (IsChangedByWindows(path)) throw new LaunchFailure("Could not read " + path + ": a name in it ends with a dot or a space. Rename it, then try again.");
        TargetPath = Path.GetFullPath(path);
    }

    /// Why: Windows drops the dot or the space, and the path then leads to another file.
    /// @purity pure
    private static bool IsChangedByWindows(string path)
    {
        return !path.StartsWith(@"\\?\", StringComparison.Ordinal) && DroppedEnd.IsMatch(path);
    }

    /// @purity pure
    private static bool IsName(string arg, string name)
    {
        return string.Equals(arg, name, StringComparison.OrdinalIgnoreCase);
    }

    /// @purity pure
    private static string ValueAfter(string[] args, ref int at)
    {
        string name = args[at];
        at++;
        if (at == args.Length || args[at].Length == 0) throw WrongArgument(name);
        return args[at];
    }

    /// @purity pure
    private static string BrowserNameOf(string text)
    {
        string name = Array.Find(BrowserNames, delegate(string known) { return IsName(text, known); });
        if (name == null) throw WrongArgument("-Browser " + text);
        return name;
    }

    /// @purity pure
    private static int KeepSecondsOf(string text)
    {
        int seconds;
        if (!int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out seconds) || seconds > MaxKeepSeconds)
            throw WrongArgument("-KeepSeconds " + text);
        return seconds;
    }

    /// @purity pure
    private static LaunchFailure WrongArgument(string argument)
    {
        return new LaunchFailure("Could not understand the command: " + argument + ". Check the command, then try again.");
    }
}

/// Spec: 5.3 and FR-L07.
internal sealed class LaunchPage
{
    private const string LaunchSlot = "<!--grsmd-launch-slot-->";
    private const string LaunchBlockId = "grsmd-launch-file";
    private const string HeadEnd = "</head>";

    private static readonly Encoding Latin1 = Encoding.GetEncoding(28591);
    private static readonly Regex Policy = new Regex("<meta http-equiv=\"Content-Security-Policy\" content=\"([^\"]*)\"\\s*/?>", RegexOptions.IgnoreCase);
    private static readonly Regex ConnectRule = new Regex(@"(?:\A|;)\s*connect-src(?=\s|;|\z)[^;]*", RegexOptions.IgnoreCase);

    private readonly byte[] html;
    private readonly int slotAt;
    private readonly int? connectEnd;

    public bool HasSlot { get { return slotAt >= 0; } }
    public bool CanLink { get { return connectEnd.HasValue; } }

    /// Why: Latin-1 gives one character for each byte, so a place in the text is a place in the bytes.
    /// @purity pure
    public LaunchPage(byte[] html)
    {
        this.html = html;
        string text = Latin1.GetString(html);
        int headEnd = text.IndexOf(HeadEnd, StringComparison.OrdinalIgnoreCase);
        string head = headEnd < 0 ? "" : text.Substring(0, headEnd);
        slotAt = head.IndexOf(LaunchSlot, StringComparison.Ordinal);
        connectEnd = ConnectEndOf(head);
    }

    /// @purity pure
    private static int? ConnectEndOf(string head)
    {
        MatchCollection policies = Policy.Matches(head);
        if (policies.Count != 1) return null;
        Group content = policies[0].Groups[1];
        MatchCollection rules = ConnectRule.Matches(content.Value);
        if (rules.Count != 1) return null;
        return content.Index + rules[0].Index + rules[0].Length;
    }

    /// @purity pure
    public static string BlockOf(string targetPath, Answer content, string grsmdUrl, string linkAttributes)
    {
        string url = grsmdUrl == null ? "" : " data-grsmd-url=\"" + Base64Of(grsmdUrl) + "\"";
        return "<script type=\"text/plain\" id=\"" + LaunchBlockId + "\" data-name=\"" + Base64Of(Path.GetFileName(targetPath))
            + "\" data-path=\"" + Base64Of(targetPath)
            + "\" data-last-modified=\"" + content.LastModifiedMs.Value.ToString(CultureInfo.InvariantCulture) + "\"" + url + linkAttributes + ">"
            + Convert.ToBase64String(content.Body) + "</script>";
    }

    /// @purity pure
    /// @param folderNames - null when the program opens no links of the document
    public static string LinkedFolderAttributeOf(string folderNames)
    {
        return folderNames == null ? "" : " data-link-folder=\"" + Base64Of(folderNames) + "\"";
    }

    /// Summary: The method shall write the page with the block in place of the slot, and with the origin, where there is one, at the end of the connect-src rule.
    /// @purity non-pure
    public void WriteTo(Stream copy, string block, string origin)
    {
        byte[] blockBytes = Encoding.ASCII.GetBytes(block);
        byte[] originBytes = Encoding.ASCII.GetBytes(origin == null ? "" : " " + origin);
        int originAt = origin == null ? html.Length : connectEnd.Value;
        int slotEnd = slotAt + LaunchSlot.Length;
        if (originAt <= slotAt)
        {
            WritePart(copy, 0, originAt);
            copy.Write(originBytes, 0, originBytes.Length);
            WritePart(copy, originAt, slotAt);
            copy.Write(blockBytes, 0, blockBytes.Length);
            WritePart(copy, slotEnd, html.Length);
            return;
        }
        WritePart(copy, 0, slotAt);
        copy.Write(blockBytes, 0, blockBytes.Length);
        WritePart(copy, slotEnd, originAt);
        copy.Write(originBytes, 0, originBytes.Length);
        WritePart(copy, originAt, html.Length);
    }

    /// @purity non-pure
    private void WritePart(Stream copy, int start, int end)
    {
        copy.Write(html, start, end - start);
    }

    /// @purity pure
    private static string Base64Of(string text)
    {
        return Convert.ToBase64String(Encoding.UTF8.GetBytes(text));
    }
}

/// Spec: FR-L07, FR-L08 and FR-L32.
internal static class CopyFolder
{
    private const string CopyPrefix = "grsmd-launch-";
    private const string CopyTimeFormat = "yyyyMMdd'T'HHmmss'Z'";
    // Why: The wait of the copy starts after the browser start, and another run must not delete the copy before the wait ends.
    private const int SweepMarginSeconds = 60;
    public const string LaterDeletion = ". GRSMD tries again the next time you open a file.";
    private const uint WriteAccess = 0x40000000;
    private const uint DescriptorRevision = 1;
    // Why: The label keeps the content from a program of the same user that Windows runs with fewer rights, such as a part of a browser.
    private const string ContentLabel = "S:(ML;;NRNW;;;ME)";

    private static readonly Regex CopyName = new Regex("\\A" + CopyPrefix + "([0-9]{8}T[0-9]{6}Z)-[0-9a-f]{32}\\.html\\z");

    /// @purity semi-pure-mutable
    public static string ReadPath()
    {
        return Path.Combine(Path.GetTempPath(), "grsmd-launcher");
    }

    /// @purity semi-pure-mutable
    public static string NewCopyPath(string folder, DateTime nowUtc, int keepSeconds)
    {
        string time = nowUtc.AddSeconds(keepSeconds + SweepMarginSeconds).ToString(CopyTimeFormat, CultureInfo.InvariantCulture);
        return Path.Combine(folder, CopyPrefix + time + "-" + Guid.NewGuid().ToString("N") + ".html");
    }

    /// @purity non-pure
    public static void DeleteOldCopies(string folder, DateTime nowUtc, LaunchReport report, FileInformation target)
    {
        if (!target.HasIdentity || !Directory.Exists(folder)) return;
        foreach (string path in Directory.GetFiles(folder, CopyPrefix + "*.html"))
        {
            DateTime? deleteAt = DeleteTimeOf(Path.GetFileName(path));
            if (!deleteAt.HasValue || deleteAt.Value > nowUtc) continue;
            try
            {
                FileInformation candidate;
                using (FileStream file = FileChange.Open(path, out candidate))
                {
                    if (target.IsSameFileAs(candidate)) continue;
                    if (!FileChange.TryDelete(file)) throw new IOException("Cannot delete the expired copy");
                }
                report.AddOutput("Deleted an old temporary copy: " + path);
            }
            catch (IOException) { report.AddWarning("Could not delete an old temporary copy: " + path + LaterDeletion); }
            catch (UnauthorizedAccessException) { report.AddWarning("Could not delete an old temporary copy: " + path + LaterDeletion); }
        }
    }

    /// @purity non-pure
    public static bool TryDelete(string path, FileInformation expected)
    {
        try
        {
            FileInformation found;
            using (FileStream file = FileChange.Open(path, out found))
            {
                return !expected.IsSameFileAs(found) || FileChange.TryDelete(file);
            }
        }
        catch (FileNotFoundException) { return true; }
        catch (DirectoryNotFoundException) { return true; }
        catch (IOException) { return false; }
        catch (UnauthorizedAccessException) { return false; }
    }

    /// @purity pure
    public static bool IsCopyName(string name) { return CopyName.IsMatch(name); }

    /// @purity pure
    private static DateTime? DeleteTimeOf(string name)
    {
        Match match = CopyName.Match(name);
        DateTime time;
        if (!match.Success || !DateTime.TryParseExact(match.Groups[1].Value, CopyTimeFormat, CultureInfo.InvariantCulture,
            DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out time)) return null;
        return time;
    }

    /// Spec: 5.3.
    /// Why: The copy holds the document and the key, and the folder can give access to other users.
    /// @purity non-pure
    public static FileStream CreateCopy(string path)
    {
        string access;
        using (WindowsIdentity identity = WindowsIdentity.GetCurrent()) access = "D:P(A;;FA;;;" + identity.User.Value + ")(A;;FA;;;SY)";
        SafeFileHandle file = CreateFile(path, access + ContentLabel);
        // Why: A drive of another system can refuse the label, and the rights alone still keep other users out.
        if (file.IsInvalid) file = CreateFile(path, access);
        if (file.IsInvalid) throw new IOException(new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error()).Message);
        return new FileStream(file, FileAccess.Write, 65536);
    }

    /// @purity non-pure
    private static SafeFileHandle CreateFile(string path, string rights)
    {
        IntPtr descriptor;
        if (!NativeMethods.ConvertStringSecurityDescriptorToSecurityDescriptor(rights, DescriptorRevision, out descriptor, IntPtr.Zero))
            throw new IOException("The rights of the copy are unknown");
        var attributes = new SecurityAttributes { Size = Marshal.SizeOf(typeof(SecurityAttributes)), Descriptor = descriptor };
        GCHandle pinned = GCHandle.Alloc(attributes, GCHandleType.Pinned);
        try { return NativeMethods.CreateFile(DevicePath.Of(path), WriteAccess, FileShare.Read, pinned.AddrOfPinnedObject(), FileMode.CreateNew, 0, IntPtr.Zero); }
        finally
        {
            pinned.Free();
            Marshal.FreeHGlobal(descriptor);
        }
    }
}

/// Spec: FR-L07 and FR-L15.
/// Summary: The class shall write the copy and keep the file open until the deletion, so the browser reads the file that the program wrote.
internal sealed class WrittenCopy
{
    private const int EndDeletionTries = 12;
    private const int EndDeletionPauseSeconds = 5;

    public readonly string Path;
    private FileStream holder;
    private FileInformation? identity;
    private readonly object deletion = new object();
    private bool isDeleted;

    /// @purity non-pure
    public WrittenCopy(string path) { Path = path; }

    /// Why: The holder shares no deletion, and begins before the writer ends, so nobody can put another file under the name in between.
    /// @purity non-pure
    public void Write(Action<Stream> write)
    {
        using (FileStream copy = CopyFolder.CreateCopy(Path))
        {
            FileInformation created = OpenedPlace.InformationOf(copy.SafeFileHandle);
            if (!created.HasIdentity) throw new IOException("The temporary copy has no identity");
            identity = created;
            holder = new FileStream(Path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            write(copy);
        }
    }

    /// @purity non-pure
    public bool TryDelete()
    {
        // Why: Final cleanup can overlap the worker, and a later file at this name belongs to somebody else.
        lock (deletion)
        {
            if (isDeleted) return true;
            if (holder != null)
            {
                holder.Dispose();
                holder = null;
            }
            isDeleted = !identity.HasValue || CopyFolder.TryDelete(Path, identity.Value);
            return isDeleted;
        }
    }

    /// Spec: FR-L15.
    /// Why: Another program can hold the copy at the end. A later launch deletes a copy that stays longer.
    /// @purity non-pure
    public void DeleteInTries()
    {
        for (int attempt = 1; !TryDelete() && attempt < EndDeletionTries; attempt++) Thread.Sleep(TimeSpan.FromSeconds(EndDeletionPauseSeconds));
    }
}

/// Spec: 5.2 and FR-L69.
/// Summary: The class shall keep the lines of a run and give them once to the caller: to the script that waits for a report, or to the standard streams.
internal sealed class LaunchReport
{
    private const int StandardInput = -10;
    private const int StandardOutput = -11;
    private const int StandardError = -12;
    private const int HandleStep = 4;
    private const int HandleSearchEnd = 8192;
    private const int ReportTries = 3;
    private const int ReportPauseMs = 300;

    private static readonly Encoding Utf8 = new UTF8Encoding(false);

    private readonly string reportId;
    private readonly List<string> outputs = new List<string>();
    private readonly List<string> warnings = new List<string>();

    /// @purity non-pure
    public LaunchReport(string reportId) { this.reportId = reportId; }

    /// @purity non-pure
    public void AddOutput(string line) { outputs.Add(line); }

    /// @purity non-pure
    public void AddWarning(string line) { warnings.Add(line); }

    /// @purity non-pure
    public void TellResult()
    {
        if (reportId != null) WriteReport(warnings.ConvertAll(AsWarning), outputs.ConvertAll(AsOutput));
        else
        {
            WriteLines(Console.OpenStandardError(), warnings.ConvertAll(AsWarning));
            WriteLines(Console.OpenStandardOutput(), outputs);
        }
        CloseStreams();
    }

    /// @purity non-pure
    public void TellError(string message)
    {
        var error = new List<string> { "error " + OneLine(message) };
        if (reportId != null) WriteReport(warnings.ConvertAll(AsWarning), error);
        else WriteLines(Console.OpenStandardError(), new List<string> { "Grsmd: " + OneLine(message) });
        CloseStreams();
    }

    /// @purity pure
    private static string AsWarning(string line) { return "warning " + OneLine(line); }

    /// @purity pure
    private static string AsOutput(string line) { return "output " + line; }

    /// @purity pure
    private static string OneLine(string text)
    {
        return text.Replace("\r", "").Replace('\n', ' ');
    }

    /// Why: The script reads the report as soon as the name is there, so the file takes the name when it is whole.
    /// @purity non-pure
    private void WriteReport(List<string> first, List<string> rest)
    {
        string path = Path.Combine(Path.GetTempPath(), "grsmd-report-" + reportId + ".txt");
        string unfinished = path + ".part";
        try
        {
            using (var stream = new FileStream(unfinished, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                WriteLines(stream, first);
                WriteLines(stream, rest);
            }
            for (int attempt = 1; !TryMove(unfinished, path); attempt++)
            {
                if (attempt == ReportTries) break;
                Thread.Sleep(ReportPauseMs);
            }
            File.Delete(unfinished);
        }
        catch (IOException) { } // Why: The script that gets no report ends this program and opens the file by itself.
        catch (UnauthorizedAccessException) { }
    }

    /// @purity non-pure
    private static bool TryMove(string from, string to)
    {
        try
        {
            File.Move(from, to);
            return true;
        }
        catch (IOException) { return false; }
        catch (UnauthorizedAccessException) { return false; }
    }

    /// @purity non-pure
    private static void WriteLines(Stream stream, List<string> lines)
    {
        byte[] bytes = Utf8.GetBytes(string.Concat(lines.ConvertAll(delegate(string line) { return line + "\r\n"; })));
        try
        {
            stream.Write(bytes, 0, bytes.Length);
            stream.Flush();
        }
        catch (IOException) { } // Why: A caller that does not read any more must not stop the opening.
    }

    /// Spec: FR-L60.
    /// Why: A caller waits for the end of these streams, and the program can stay for hours.
    /// @purity non-pure
    private static void CloseStreams()
    {
        foreach (int stream in new[] { StandardInput, StandardOutput, StandardError })
        {
            IntPtr handle = NativeMethods.GetStdHandle(stream);
            if (handle == IntPtr.Zero || handle == new IntPtr(-1)) continue;
            NativeMethods.SetStdHandle(stream, IntPtr.Zero);
            CloseCopiesOf(handle);
            NativeMethods.CloseHandle(handle);
        }
    }

    /// Why: The runtime of .NET keeps a second handle of the output from its start, which holds the stream open too.
    /// @purity non-pure
    private static void CloseCopiesOf(IntPtr handle)
    {
        for (int value = HandleStep; value < HandleSearchEnd; value += HandleStep)
        {
            var candidate = new IntPtr(value);
            if (candidate != handle && NativeMethods.CompareObjectHandles(candidate, handle)) NativeMethods.CloseHandle(candidate);
        }
    }
}

/// Summary: The class shall hold a copy that the browser has or gets, until the wait of the copy or the last link ends.
internal sealed class OpenedCopy
{
    private readonly WrittenCopy writtenCopy;
    private readonly int keepSeconds;
    private readonly SaveServer server;

    /// @purity semi-pure-immutable
    public string Url { get { return new Uri(writtenCopy.Path).AbsoluteUri; } }

    /// @purity non-pure
    public OpenedCopy(WrittenCopy writtenCopy, int keepSeconds, SaveServer server)
    {
        this.writtenCopy = writtenCopy;
        this.keepSeconds = keepSeconds;
        this.server = server;
    }

    /// Spec: FR-L15.
    /// @purity non-pure
    public void KeepUntilEnd()
    {
        try
        {
            if (server == null) Thread.Sleep(TimeSpan.FromSeconds(keepSeconds));
            else using (server) server.Run();
        }
        finally { writtenCopy.DeleteInTries(); }
    }
}

/// Spec: FR-L75.
/// Summary: The class shall keep the copies of the linked files, each on a thread of its own, until their waits and links end.
/// Why: The pages are independent, so the page of the first file can close while the page of another file is still in use.
internal sealed class LinkedCopies
{
    // Why: A page that asks again and again must not fill the disk with copies.
    private const int MaxCopies = 32;

    private int count;

    /// @purity non-pure
    public string Open(Func<OpenedCopy> open)
    {
        bool isKept = false;
        try
        {
            if (Interlocked.Increment(ref count) > MaxCopies) throw new LinkRefused();
            OpenedCopy opened = open();
            new Thread(delegate() { Keep(opened); }).Start();
            isKept = true;
            return opened.Url;
        }
        finally
        {
            if (!isKept) Interlocked.Decrement(ref count);
        }
    }

    /// @purity non-pure
    private void Keep(OpenedCopy opened)
    {
        try { Program.Keep(opened); }
        finally { Interlocked.Decrement(ref count); }
    }
}

/// Spec: UC-1 and FR-L66.
internal sealed class OpenFileInGrsmd
{
    private const int MinBrowserKeepSeconds = 5;
    private const string LauncherName = "Open-Grsmd.ps1";
    private const string ConsoleHost = "conhost.exe";
    private const string PersonalHelpName = "grsmd-launcher-personal-help.md";
    private const string PersonalHelpStart = "Temporary folder of Open-Grsmd.ps1: `";
    private const string PersonalHelpEnd = "`\n\nTo open it, paste the path into the address bar of File Explorer.\n\n"
        + "How to use the launcher: `Get-Help .\\Open-Grsmd.ps1 -Full`\n";

    private static readonly Regex SaveTempName = new Regex(@"\A\.grsmd-[0-9a-f]{32}\.tmp\z");
    private static readonly TimeSpan SaveTempAge = TimeSpan.FromDays(1);
    private static readonly Dictionary<string, string> BrowserPrograms = new Dictionary<string, string>
    {
        { "Edge", "msedge.exe" }, { "Chrome", "chrome.exe" }, { "Firefox", "firefox.exe" }
    };

    private readonly LaunchOrder order;
    private readonly bool isElevated;
    private readonly LaunchReport report;
    private readonly LinkedCopies linkedCopies;

    /// @purity non-pure
    public OpenFileInGrsmd(LaunchOrder order, bool isElevated, LaunchReport report, LinkedCopies linkedCopies)
    {
        this.linkedCopies = linkedCopies;
        this.order = order;
        this.isElevated = isElevated;
        this.report = report;
    }

    /// Spec: 4.4.
    /// @purity non-pure
    public OpenedCopy Open()
    {
        // Section: Checking
        if (order.StartsBrowser && order.KeepSeconds < MinBrowserKeepSeconds)
            throw new LaunchFailure("-KeepSeconds is too small. Give 5 or more, or add -NoStart.");
        CheckTarget();
        return OpenTarget(ReadOrFail(order.TargetPath, delegate { return new TargetFile(order.TargetPath); }), null, "");
    }

    /// Spec: FR-L75.
    /// @purity non-pure
    /// @returns the address of the page with the linked file
    private string OpenLinked(LinkedFolder linkedFolder, byte[] request)
    {
        string[] names = LinkedFolder.NamesOf(request);
        return linkedCopies.Open(delegate
        {
            TargetFile target = linkedFolder.Take(names);
            var opening = new OpenFileInGrsmd(order.ForLinked(linkedFolder.PathOf(names)), isElevated, new LaunchReport(null), linkedCopies);
            return opening.OpenTarget(target, linkedFolder, string.Join("/", names, 0, names.Length - 1));
        });
    }

    /// @purity non-pure
    /// @param linkedFolder - the folder of the links, or null for the file that the user opened
    /// @param folderNames - the way from that folder to the folder of the file, with "/" between the names
    private OpenedCopy OpenTarget(TargetFile target, LinkedFolder linkedFolder, string folderNames)
    {
        Answer content = ReadOrFail(order.TargetPath, target.Read);
        LaunchPage page = ReadPage();
        string browserPath = order.StartsBrowser ? ReadBrowserPath() : null;

        // Section: Writing
        DateTime nowUtc = DateTime.UtcNow;
        string folder = CopyFolder.ReadPath();
        if (content.Identity.HasValue && content.Identity.Value.HasIdentity)
            DeleteOldSaveTemps(nowUtc, content.Identity.Value);
        if (linkedFolder == null) WritePersonalHelp(folder);
        var writtenCopy = new WrittenCopy(CopyFolder.NewCopyPath(folder, nowUtc, order.KeepSeconds));
        bool canLink = CanLink(target, page);
        if (canLink && linkedFolder == null) linkedFolder = TryReadLinkedFolder(target);
        SaveServer server = canLink ? StartServer(target, writtenCopy, linkedFolder) : null;
        string linkAttributes = server == null ? "" : server.LinkAttributes + LaunchPage.LinkedFolderAttributeOf(linkedFolder == null ? null : folderNames);
        bool isOpened = false;
        try
        {
            WriteCopy(writtenCopy, page, LaunchPage.BlockOf(order.TargetPath, content, FileUrlOf(order.GrsmdPath), linkAttributes),
                server, nowUtc, content.Identity.GetValueOrDefault());

            // Section: Starting
            if (order.StartsBrowser) StartBrowser(browserPath, writtenCopy.Path);
            AddResult(writtenCopy.Path, server != null);
            isOpened = true;
            return new OpenedCopy(writtenCopy, order.KeepSeconds, server);
        }
        finally
        {
            if (!isOpened)
            {
                if (server != null) server.Dispose();
                if (!writtenCopy.TryDelete()) report.AddWarning("Could not delete the temporary copy: " + writtenCopy.Path + CopyFolder.LaterDeletion);
            }
        }
    }

    /// @purity semi-pure-mutable
    private void CheckTarget()
    {
        string path = DevicePath.Of(order.TargetPath);
        if (Directory.Exists(path)) throw new LaunchFailure("This is a folder: " + order.TargetPath + ". Open a file in it.");
        if (!File.Exists(path)) throw new LaunchFailure("File not found: " + order.TargetPath + ". Check the name and the folder.");
        if (new FileInfo(path).Length > TargetFile.MaxBytes)
            throw new LaunchFailure("The file is too large: " + order.TargetPath + ". GRSMD opens files up to 5 MB.");
    }

    /// @purity semi-pure-mutable
    private LaunchPage ReadPage()
    {
        string path = DevicePath.Of(order.GrsmdPath);
        if (!File.Exists(path)) throw LaunchFailure.MissingPage(order.GrsmdPath);
        var page = new LaunchPage(ReadOrFail(order.GrsmdPath, delegate { return File.ReadAllBytes(path); }));
        if (!page.HasSlot) throw new LaunchFailure("This GRSMD.html is too old: " + order.GrsmdPath + ". Download the newest one.");
        return page;
    }

    /// @purity semi-pure-mutable
    private static T ReadOrFail<T>(string path, Func<T> read)
    {
        try { return read(); }
        catch (IOException error) { throw CannotRead(path, error); }
        catch (UnauthorizedAccessException error) { throw CannotRead(path, error); }
    }

    /// @purity pure
    private static LaunchFailure CannotRead(string path, Exception error)
    {
        return new LaunchFailure("Could not read " + path + ": " + LaunchFailure.ReasonOf(error).Replace(DevicePath.Of(path), path)
            + ". Close other programs that use the file, then try again.");
    }

    /// Spec: FR-L09, FR-L16 and FR-L89.
    /// @purity semi-pure-mutable
    private string ReadBrowserPath()
    {
        if (order.BrowserName == "Default")
        {
            // Why: The default action has handed a copy back when the copy is the target.
            if (!CopyFolder.IsCopyName(Path.GetFileName(order.TargetPath)) && !CheckOpensHtml()) return null;
            foreach (string name in new[] { "Edge", "Chrome", "Firefox" })
            {
                string browser = ReadNamedBrowserPath(BrowserPrograms[name]);
                if (browser != null && !OpenWithOpener.IsGrsmdExecutable(browser)) return browser;
            }
            throw BrowserStartFailure("GRSMD is the default app for HTML and Edge, Chrome and Firefox were not found");
        }

        string path = ReadNamedBrowserPath(BrowserPrograms[order.BrowserName]);
        if (path != null) return path;
        throw new LaunchFailure(order.BrowserName + " was not found. Install it, or choose another browser with -Browser.");
    }

    /// Spec: FR-L89.
    /// Summary: The method shall tell whether GRSMD is the default app of Windows for HTML.
    /// Why: The console host of Windows runs the command of the script, so the command is read for that executable only.
    /// @purity semi-pure-mutable
    private static bool CheckOpensHtml()
    {
        const uint Command = 1, Executable = 2;
        string executable = ReadHtmlDefault(Executable);
        if (OpenWithOpener.IsGrsmdExecutable(executable)) return true;
        if (executable == null || !executable.EndsWith("\\" + ConsoleHost, StringComparison.OrdinalIgnoreCase)) return false;
        string command = ReadHtmlDefault(Command);
        return command != null && command.IndexOf("\\" + LauncherName + "\"", StringComparison.OrdinalIgnoreCase) >= 0;
    }

    /// @purity semi-pure-mutable
    /// @param field - what Windows tells of the default action
    private static string ReadHtmlDefault(uint field)
    {
        const uint NoTruncate = 0x20;
        var value = new StringBuilder(260);
        uint length = (uint)value.Capacity;
        // Why: ShellExecute uses the default verb when ProcessStartInfo leaves Verb empty.
        if (NativeMethods.AssocQueryString(NoTruncate, field, ".html", null, value, ref length) == 0) return value.ToString();
        if (length <= value.Capacity || length > 32768) return null;
        value = new StringBuilder((int)length);
        return NativeMethods.AssocQueryString(NoTruncate, field, ".html", null, value, ref length) == 0 ? value.ToString() : null;
    }

    /// @purity semi-pure-mutable
    private static string ReadNamedBrowserPath(string program)
    {
        foreach (RegistryKey root in new[] { Registry.CurrentUser, Registry.LocalMachine })
        {
            using (RegistryKey key = root.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\" + program))
            {
                string value = key == null ? null : key.GetValue("") as string;
                string path = value == null ? "" : value.Trim('"');
                if (File.Exists(path)) return path;
            }
        }
        return null;
    }

    /// Spec: FR-L57.
    /// @purity non-pure
    private void DeleteOldSaveTemps(DateTime nowUtc, FileInformation target)
    {
        string targetPath = DevicePath.Of(order.TargetPath);
        try
        {
            foreach (string path in Directory.GetFiles(Path.GetDirectoryName(targetPath), ".grsmd-*.tmp"))
            {
                if (string.Equals(path, targetPath, StringComparison.OrdinalIgnoreCase) || !SaveTempName.IsMatch(Path.GetFileName(path))) continue;
                DeleteOldSaveTemp(path, nowUtc - SaveTempAge, target);
            }
        }
        catch (IOException) { return; }
        catch (UnauthorizedAccessException) { return; }
    }

    /// Why: A link can lead to the only copy of a document left by a stopped save.
    /// @purity non-pure
    private static void DeleteOldSaveTemp(string path, DateTime beforeUtc, FileInformation target)
    {
        try
        {
            FileInformation candidate;
            using (FileStream file = FileChange.Open(path, out candidate))
            {
                if (candidate.IsSameFileAs(target) || candidate.LastWriteTicks >= beforeUtc.ToFileTimeUtc()) return;
                FileChange.TryDelete(file);
            }
        }
        catch (IOException) { return; }
        catch (UnauthorizedAccessException) { return; }
    }

    /// Spec: FR-L27 to FR-L29.
    /// Why: The folder of GRSMD.html is the folder of the launcher only while the script is there.
    /// @purity non-pure
    private void WritePersonalHelp(string copyFolder)
    {
        string launcherFolder = Path.GetDirectoryName(order.GrsmdPath);
        if (!File.Exists(Path.Combine(launcherFolder, LauncherName))) return;
        string helpPath = Path.Combine(launcherFolder, PersonalHelpName);
        string text = PersonalHelpStart + copyFolder + PersonalHelpEnd;
        try
        {
            string old = File.Exists(helpPath) ? File.ReadAllText(helpPath) : null;
            if (old == null || (old != text && IsPersonalHelp(old))) File.WriteAllText(helpPath, text);
        }
        catch (IOException error) { report.AddWarning(HelpNotWritten(helpPath, error)); }
        catch (UnauthorizedAccessException error) { report.AddWarning(HelpNotWritten(helpPath, error)); }
    }

    /// @purity pure
    private static string HelpNotWritten(string helpPath, Exception error)
    {
        return "Could not write " + helpPath + ": " + LaunchFailure.ReasonOf(error) + ". Your file opens anyway.";
    }

    /// Why: A file with this name can hold notes of the user, or be the opened document itself, so only the text of the launcher is replaced.
    /// @purity pure
    private static bool IsPersonalHelp(string text)
    {
        if (!text.StartsWith(PersonalHelpStart, StringComparison.Ordinal) || !text.EndsWith(PersonalHelpEnd, StringComparison.Ordinal)) return false;
        int length = text.Length - PersonalHelpStart.Length - PersonalHelpEnd.Length;
        if (length <= 0) return false;
        string folder = text.Substring(PersonalHelpStart.Length, length);
        bool isDrivePath = Regex.IsMatch(folder, @"\A[A-Za-z]:\\");
        bool isSharePath = folder.StartsWith(@"\\", StringComparison.Ordinal);
        if (!isDrivePath && !isSharePath) return false;
        string[] names = folder.Substring(isDrivePath ? 3 : 2).Split('\\');
        if (isSharePath && names.Length < 3) return false;
        return names[names.Length - 1] == "grsmd-launcher" && Array.TrueForAll(names, LinkedFolder.IsPlainName);
    }

    /// Spec: FR-L50, FR-L56 and FR-L68.
    /// @purity semi-pure-mutable
    private bool CanLink(TargetFile target, LaunchPage page)
    {
        return order.KeepSeconds > 0 && !isElevated && page.CanLink && !target.CheckIsLink();
    }

    /// Why: A folder that Windows does not describe only costs the opening of links without a question.
    /// @purity semi-pure-mutable
    private LinkedFolder TryReadLinkedFolder(TargetFile target)
    {
        try { return new LinkedFolder(Path.GetDirectoryName(order.TargetPath), target); }
        catch (IOException) { return null; }
    }

    /// Spec: FR-L55.
    /// @purity non-pure
    private SaveServer StartServer(TargetFile target, WrittenCopy writtenCopy, LinkedFolder linkedFolder)
    {
        try
        {
            return new SaveServer(target, writtenCopy, order.KeepSeconds, delegate(byte[] request)
            {
                if (linkedFolder == null) throw new LinkRefused();
                return OpenLinked(linkedFolder, request);
            });
        }
        catch (SocketException error)
        {
            report.AddWarning("Could not connect Save to the file: " + LaunchFailure.ReasonOf(error) + ". Save will ask where to save.");
            return null;
        }
    }

    /// @purity non-pure
    private void WriteCopy(WrittenCopy writtenCopy, LaunchPage page, string block, SaveServer server, DateTime nowUtc, FileInformation target)
    {
        string folder = Path.GetDirectoryName(writtenCopy.Path);
        try
        {
            CopyFolder.DeleteOldCopies(folder, nowUtc, report, target);
            Directory.CreateDirectory(folder);
            writtenCopy.Write(delegate(Stream copy) { page.WriteTo(copy, block, server == null ? null : server.PageOrigin); });
        }
        catch (IOException error) { throw CannotWriteCopy(folder, error); }
        catch (UnauthorizedAccessException error) { throw CannotWriteCopy(folder, error); }
    }

    /// @purity pure
    private static LaunchFailure CannotWriteCopy(string folder, Exception error)
    {
        return new LaunchFailure("Could not write the temporary copy in " + folder + ": " + LaunchFailure.ReasonOf(error)
            + ". Check the folder and the free space, then try again.");
    }

    /// Spec: FR-L33 and FR-L34.
    /// @purity pure
    private static string FileUrlOf(string fullPath)
    {
        Uri url;
        return Uri.TryCreate(fullPath, UriKind.Absolute, out url) && url.IsFile ? url.AbsoluteUri : null;
    }

    /// Spec: FR-L09.
    /// @purity non-pure
    private static void StartBrowser(string browserPath, string copyPath)
    {
        ProcessStartInfo start = browserPath == null
            ? new ProcessStartInfo(copyPath)
            : new ProcessStartInfo(browserPath, "\"" + new Uri(copyPath).AbsoluteUri + "\"");
        start.UseShellExecute = true;
        try { using (Process.Start(start)) { } }
        catch (System.ComponentModel.Win32Exception error)
        {
            throw BrowserStartFailure(LaunchFailure.ReasonOf(error));
        }
    }

    /// @purity pure
    private static LaunchFailure BrowserStartFailure(string reason)
    {
        return new LaunchFailure("Could not start the browser: " + reason
            + ". Choose a default browser in the Windows Settings, then try again.");
    }

    /// @purity non-pure
    private void AddResult(string copyPath, bool isLinked)
    {
        if (!order.StartsBrowser) report.AddOutput("Temporary copy: " + copyPath);
        else
        {
            report.AddOutput("Opened in GRSMD: " + order.TargetPath);
            report.AddOutput(isLinked
                ? "Press [Save] in GRSMD to save over the file."
                : "To save over the file, press [Save] in GRSMD and paste the path with Ctrl+V as the file name.");
        }
        report.AddOutput("The temporary copy is deleted in " + order.KeepSeconds.ToString(CultureInfo.InvariantCulture) + " s.");
    }
}

/// Spec: FR-L81 to FR-L86.
internal static class OpenWithOpener
{
    private const string OpenerName = "GRSMD.exe";
    private const string ApplicationKey = @"Software\GRSMD";
    private const string LaunchValue = "OpenWithLaunch";
    private const string NotReady = "GRSMD is not ready for Open with. Run Register-Grsmd.ps1 again from your GRSMD folder.";
    private static readonly Regex Location = new Regex(@"\A([0-9a-f]{64})\|([^|]+)\z");
    private static readonly Regex DrivePath = new Regex(@"\A[A-Za-z]:\\[^:*?""<>|/]+\z");
    private static readonly Regex ProgramName = new Regex(@"\Agrsmd-[0-9a-f]{64}\.exe\z", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    /// @purity semi-pure-mutable
    public static bool IsInvocation(string[] args)
    {
        if (args.Length != 1 || args[0].StartsWith("-", StringComparison.Ordinal)) return false;
        string folder = ReadProgramFolder();
        return folder != null && string.Equals(Assembly.GetExecutingAssembly().Location,
            Path.Combine(folder, OpenerName), StringComparison.OrdinalIgnoreCase);
    }

    /// @purity semi-pure-mutable
    public static bool IsGrsmdExecutable(string executable)
    {
        if (string.IsNullOrEmpty(executable)) return false;
        string name = Path.GetFileName(executable);
        return string.Equals(name, OpenerName, StringComparison.OrdinalIgnoreCase) || ProgramName.IsMatch(name)
            || string.Equals(executable, Assembly.GetExecutingAssembly().Location, StringComparison.OrdinalIgnoreCase);
    }

    /// @purity semi-pure-mutable
    private static string ReadProgramFolder()
    {
        string local = Environment.GetEnvironmentVariable("LOCALAPPDATA");
        return string.IsNullOrEmpty(local) ? null : Path.Combine(local, "grsmd-launcher");
    }

    /// @purity semi-pure-mutable
    private static string ReadLocation()
    {
        try
        {
            using (RegistryKey key = Registry.CurrentUser.OpenSubKey(ApplicationKey))
            {
                if (key == null || key.GetValueKind(LaunchValue) != RegistryValueKind.String) return null;
                return key.GetValue(LaunchValue, null, RegistryValueOptions.DoNotExpandEnvironmentNames) as string;
            }
        }
        catch (IOException) { return null; }
        catch (UnauthorizedAccessException) { return null; }
        catch (System.Security.SecurityException) { return null; }
    }

    /// @purity semi-pure-mutable
    private static bool IsLocalPath(string path)
    {
        if (!DrivePath.IsMatch(path)) return false;
        try
        {
            if (!string.Equals(Path.GetFullPath(path), path, StringComparison.OrdinalIgnoreCase)) return false;
            if (Array.Exists(path.Split('\\'), part => part.EndsWith(".") || part.EndsWith(" "))) return false;
            DriveType drive = new DriveInfo(Path.GetPathRoot(path)).DriveType;
            if (drive != DriveType.Fixed && drive != DriveType.Removable && drive != DriveType.Ram) return false;
            return !PathLinks.HasOther(DevicePath.Of(path), new List<int>());
        }
        catch (ArgumentException) { return false; }
        catch (IOException) { return false; }
        catch (UnauthorizedAccessException) { return false; }
    }

    /// @purity non-pure
    public static void ForwardFile(string target, bool isElevated)
    {
        if (isElevated) throw new LaunchFailure(NotReady);
        string folder = ReadProgramFolder();
        string location = ReadLocation();
        int error = StartProgram(folder, location, target);
        if (error == 0) return;

        // Why: A registration can publish a new pair and sweep the old program between the read and CreateProcess.
        if (error == 2 || error == 3)
        {
            string updated = ReadLocation();
            if (updated != location && StartProgram(folder, updated, target) == 0) return;
        }
        throw new LaunchFailure(NotReady);
    }

    /// @purity non-pure
    private static int StartProgram(string folder, string location, string target)
    {
        Match pair = Location.Match(location ?? "");
        if (!pair.Success || folder == null) throw new LaunchFailure(NotReady);
        string page = pair.Groups[2].Value;
        if (!IsLocalPath(page) || !string.Equals(Path.GetFileName(page), "GRSMD.html", StringComparison.OrdinalIgnoreCase))
            throw new LaunchFailure(NotReady);
        if (!File.Exists(DevicePath.Of(page))) throw LaunchFailure.MissingPage(page);

        string executable = Path.Combine(folder, "grsmd-" + pair.Groups[1].Value + ".exe");
        if (!IsLocalPath(executable)) throw new LaunchFailure(NotReady);
        var command = new StringBuilder(ArgumentOf(executable) + " -GrsmdPath " + ArgumentOf(page) + " " + ArgumentOf(target));
        var startup = new ChildStartup { Size = Marshal.SizeOf(typeof(ChildStartup)) };
        ChildProcess child;
        if (!NativeMethods.CreateProcess(executable, command, IntPtr.Zero, IntPtr.Zero, false, 0, IntPtr.Zero,
            Environment.SystemDirectory, ref startup, out child)) return Marshal.GetLastWin32Error();
        NativeMethods.CloseHandle(child.Thread);
        NativeMethods.CloseHandle(child.Process);
        return 0;
    }

    /// Why: The Windows argument parser counts the backslashes before each quote, including the closing quote.
    /// @purity pure
    private static string ArgumentOf(string text)
    {
        string escaped = Regex.Replace(text, @"\\+\z", "$0$0");
        return "\"" + Regex.Replace(escaped, @"(\\*)""", "$1$1\\\"") + "\"";
    }
}

internal static class Program
{
    private const uint ErrorIconInFront = 0x00010010;

    /// @purity non-pure
    private static int Main(string[] args)
    {
        if (LaunchOrder.IsSelfCheck(args)) return CheckSelf();
        string reportId = LaunchOrder.ReportIdOf(args);
        var report = new LaunchReport(reportId);
        OpenedCopy opened;
        try
        {
            LaunchOrder order = LaunchOrder.Read(args);
            // Why: The program can stay for hours, and a current directory cannot be deleted or renamed.
            Environment.CurrentDirectory = Environment.SystemDirectory;
            bool isElevated = CheckIsElevated();
            if (OpenWithOpener.IsInvocation(args))
            {
                OpenWithOpener.ForwardFile(order.TargetPath, isElevated);
                return 0;
            }
            opened = new OpenFileInGrsmd(order, isElevated, report, new LinkedCopies()).Open();
            report.TellResult();
        }
        catch (Exception error)
        {
            string message = error is LaunchFailure ? error.Message : "Could not open the file: " + LaunchFailure.ReasonOf(error) + ". Try again.";
            report.TellError(message);
            // Why: A double-click has no other place for the error, and a caller that waits for a report or takes only the copy has its own.
            if (reportId == null && !LaunchOrder.HasNoStart(args))
                NativeMethods.MessageBox(IntPtr.Zero, message, "GRSMD", ErrorIconInFront);
            return 1;
        }
        return Keep(opened);
    }

    /// Spec: FR-L71.
    /// Summary: The method shall do what a linked opening needs from this PC, without a document, a copy or a window.
    /// @purity non-pure
    private static int CheckSelf()
    {
        var report = new LaunchReport(null);
        try
        {
            string own = Assembly.GetExecutingAssembly().Location;
            using (new SaveServer(new TargetFile(own), new WrittenCopy(own), 0, null)) { }
            return 0;
        }
        catch (Exception error)
        {
            report.TellError(LaunchFailure.ReasonOf(error));
            return 1;
        }
    }

    /// @purity non-pure
    public static int Keep(OpenedCopy opened)
    {
        SaveServer.GiveBackMemory();
        try
        {
            opened.KeepUntilEnd();
            return 0;
        }
        catch (Exception) { return 1; } // Why: The page tells the user that the link is lost, and nobody reads an output any more.
    }

    /// Spec: FR-L68.
    /// @purity semi-pure-mutable
    private static bool CheckIsElevated()
    {
        using (WindowsIdentity identity = WindowsIdentity.GetCurrent())
            return new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator);
    }
}
