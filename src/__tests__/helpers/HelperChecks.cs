using System;
using System.Collections.Concurrent;
using System.ComponentModel;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

// Why: The state machines and the replacement of the file have no way in from outside, so the tests compile this file together with Grsmd.cs.
internal static class HelperChecks
{
    private static int Main(string[] args)
    {
        if (args[0] == "steps")
        {
            WriteSteps<HelperState, HelperTrigger, HelperEffect>("helper", StateTables.Helper);
            WriteSteps<CopyState, CopyTrigger, CopyEffect>("copy", StateTables.Copy);
            WriteSteps<ConnectionState, ConnectionTrigger, ConnectionEffect>("connection", StateTables.Connection);
            WriteSteps<TimerState, TimerTrigger, TimerEffect>("timer", StateTables.Timer);
            return 0;
        }
        if (args[0] == "pendingWrite" || args[0] == "lateDispatch" || args[0] == "wholeTimeout" || args[0] == "partialTimeout")
        {
            Console.WriteLine(DispatchWrite(args[1], args[0]));
            return 0;
        }
        if (args[0] == "copyRetry")
        {
            Console.WriteLine(CheckCopyRetry(args[1]));
            return 0;
        }
        if (args[0] == "linkTags")
        {
            foreach (string tag in args)
            {
                if (tag != "linkTags") Console.WriteLine(PathLinks.IsLinkTag(Convert.ToUInt32(tag, 16)));
            }
            return 0;
        }
        if (args[0] == "heldRename" || args[0] == "lateRename" || args[0] == "blockedRename" || args[0] == "sharedRetries")
        {
            Console.WriteLine(CheckTemporaryRename(args[0], args[1]));
            return 0;
        }
        if (args[0] == "watchSaves" || args[0] == "watchWindows")
        {
            Console.WriteLine(CheckDocumentName(args[1], args[0] == "watchWindows"));
            return 0;
        }
        if (args[0] == "changedBeforeRead")
        {
            Console.WriteLine(CheckChangedTarget(args[1], args[2], args[3]));
            return 0;
        }
        if (args[0] == "admissions")
        {
            Console.WriteLine(CheckAdmissions(args[1]));
            return 0;
        }
        if (args[0] == "aliases")
        {
            Console.WriteLine(StatusOfAliasSaves(args[1]));
            return 0;
        }
        if (args[0] == "linked")
        {
            Console.WriteLine(OutcomeOfLink(args[1], args[2], args.Length > 3 ? new WideFolders(args[3], new[] { args[4] }) : null));
            return 0;
        }
        if (args[0] == "stalled") return HoldOpening(args[1], args[2] == "deletion");
        if (args[0] == "turn")
        {
            Console.WriteLine(StatusOfSaveWithoutTurn(args[1], args[2]));
            return 0;
        }
        if (args[0] == "unsteady")
        {
            Console.WriteLine(OutcomeOfUnsteadyReads(args[1]));
            return 0;
        }
        if (args[0] == "elevated")
        {
            var order = LaunchOrder.Read(new[] { args[1], "-GrsmdPath", args[2], "-NoStart", "-KeepSeconds", "1" });
            var report = new LaunchReport(null);
            OpenedCopy opened = new OpenFileInGrsmd(order, true, report, new LinkedCopies()).Open();
            string folder = CopyFolder.ReadPath();
            Console.WriteLine(File.ReadAllText(Directory.GetFiles(folder)[0]));
            opened.KeepUntilEnd();
            Console.WriteLine("left " + Directory.GetFiles(folder).Length);
            return 0;
        }
        Console.WriteLine(StatusOfSave(args[0], args[1], int.Parse(args[2])));
        return 0;
    }

    // Summary: The method shall ask for a linked file as the page of the opened file does, with other wide folders than those of this PC where the test gives some.
    private static string OutcomeOfLink(string openedPath, string names, WideFolders wide)
    {
        Func<WideFolders> readWideFolders = null;
        if (wide != null) readWideFolders = delegate { return wide; };
        try
        {
            var folder = new LinkedFolder(Path.GetDirectoryName(openedPath), new TargetFile(openedPath), readWideFolders);
            folder.Take(LinkedFolder.NamesOf(Encoding.UTF8.GetBytes(names)));
            return "found";
        }
        catch (Exception error) { return error.GetType().Name; }
    }

    // Summary: The method shall take each event in each state, once with no guard true and once for each guard, and write what the machine did.
    private static void WriteSteps<TState, TTrigger, TEffect>(string name, string table)
    {
        foreach (TState source in Enum.GetValues(typeof(TState)))
        {
            foreach (TTrigger trigger in Enum.GetValues(typeof(TTrigger)))
            {
                foreach (Guard open in Enum.GetValues(typeof(Guard)))
                {
                    var effects = new StringBuilder();
                    var machine = new StateMachine<TState, TTrigger, TEffect>(table, source,
                        delegate(TEffect effect) { effects.Append(' ').Append(effect); }, delegate(Guard guard) { return guard == open; });
                    string outcome;
                    try { machine.Take(trigger); outcome = machine.CurrentState.ToString(); }
                    catch (InvalidOperationException) { outcome = "error"; }
                    catch (System.Collections.Generic.KeyNotFoundException) { outcome = "final"; }
                    Console.WriteLine(name + " " + source + " " + trigger + " " + open + " > " + outcome + effects);
                }
            }
        }
    }

    private static T FieldOf<T>(object owner, string name)
    {
        return (T)owner.GetType().GetField(name, BindingFlags.Instance | BindingFlags.NonPublic).GetValue(owner);
    }

    private static string CheckCopyRetry(string path)
    {
        var copy = new WrittenCopy(path);
        copy.Write(delegate(Stream stream) { stream.WriteByte(1); });
        bool first;
        using (File.Open(path, FileMode.Open, FileAccess.Read, FileShare.Read))
            first = copy.TryDelete();
        File.WriteAllText(path + ".other", "another file");
        File.Delete(path);
        File.Move(path + ".other", path);
        return first + " " + copy.TryDelete() + " " + copy.TryDelete();
    }

    private static string CheckChangedTarget(string alias, string path, string build)
    {
        var target = new TargetFile(alias);
        File.WriteAllText(path + ".other", "only copy");
        File.SetLastWriteTimeUtc(path + ".other", DateTime.UtcNow.AddDays(-2));
        File.Move(path, path + ".before");
        File.Move(path + ".other", path);
        var order = LaunchOrder.Read(new[] { alias, "-GrsmdPath", build, "-NoStart", "-KeepSeconds", "0" });
        var opening = new OpenFileInGrsmd(order, false, new LaunchReport(null), new LinkedCopies());
        var method = typeof(OpenFileInGrsmd).GetMethod("OpenTarget", BindingFlags.Instance | BindingFlags.NonPublic);
        var opened = (OpenedCopy)method.Invoke(opening, new object[] { target, null, "" });
        opened.KeepUntilEnd();
        return File.Exists(path) ? File.ReadAllText(path) : "deleted";
    }

    private static string DispatchWrite(string path, string scenario)
    {
        bool hasWholeRequest = scenario != "partialTimeout";
        bool expiresConnection = scenario == "wholeTimeout" || scenario == "partialTimeout";
        var target = new TargetFile(path);
        var copy = new WrittenCopy(path + ".html");
        using (var client = new TcpClient())
        using (var server = new SaveServer(target, copy, 60, null))
        {
            var listener = FieldOf<TcpListener>(server, "listener");
            var events = FieldOf<EventDispatcher>(server, "events");
            var queue = FieldOf<BlockingCollection<Action>>(events, "arrived");
            var helper = FieldOf<StateMachine<HelperState, HelperTrigger, HelperEffect>>(server, "helper");
            var address = (IPEndPoint)listener.LocalEndpoint;
            client.Connect(address);
            client.ReceiveTimeout = 5000;
            NetworkStream stream = client.GetStream();
            string head = "POST /write HTTP/1.1\r\nHost: " + address + "\r\nOrigin: null\r\nX-Grsmd-Key: "
                + FieldOf<string>(server, "key") + "\r\nX-Grsmd-Base: " + FingerprintOf(target.Read().Body)
                + "\r\nContent-Length: 5\r\n\r\nafter";
            byte[] request = Encoding.ASCII.GetBytes(head);
            stream.Write(request, 0, hasWholeRequest ? request.Length : request.Length - 1);

            // Why: The timer must run after the earlier event and before the complete write waiting behind it.
            events.Post(delegate
            {
                if (scenario == "lateDispatch") Thread.Sleep(25100);
                helper.Take(HelperTrigger.LinkOpened);
                helper.Take(HelperTrigger.KeepTimeExpired);
                helper.Take(HelperTrigger.LinkClosed);
            });
            typeof(SaveServer).GetMethod("Admit", BindingFlags.Instance | BindingFlags.NonPublic)
                .Invoke(server, new object[] { listener.AcceptTcpClient() });
            var connection = FieldOf<System.Collections.Generic.List<Connection>>(server, "connections")[0];
            if (hasWholeRequest && !SpinWait.SpinUntil(delegate { return queue.Count == 2; }, 5000))
                throw new TimeoutException("The complete write did not reach the dispatcher");
            if (expiresConnection)
            {
                typeof(HelperTimer).GetField("dueAt", BindingFlags.Instance | BindingFlags.NonPublic)
                    .SetValue(connection.Timer, TimeSpan.Zero);
            }
            ConnectionState stateAtGrace = ConnectionState.Receiving;
            events.NewTimer(0, delegate
            {
                stateAtGrace = connection.Machine.CurrentState;
                if (expiresConnection && connection.Timer.Remaining().HasValue)
                    throw new InvalidOperationException("The receive timer did not expire");
                helper.Take(HelperTrigger.GraceTimeExpired);
            }).Start();
            server.Run();
            if (!hasWholeRequest) return stateAtGrace.ToString();
            if (!client.Client.Poll(1000000, SelectMode.SelectRead)) return "unanswered";
            using (var reader = new StreamReader(stream, Encoding.ASCII))
                return reader.ReadLine() ?? "closed";
        }
    }

    private static string CheckAdmissions(string path)
    {
        using (var first = new TcpClient())
        using (var second = new TcpClient())
        {
            int waiting = 0;
            using (var server = new SaveServer(new TargetFile(path), new WrittenCopy(path + ".html"), 60, null))
            {
                var listener = FieldOf<TcpListener>(server, "listener");
                var events = FieldOf<EventDispatcher>(server, "events");
                var queue = FieldOf<BlockingCollection<Action>>(events, "arrived");
                var helper = FieldOf<StateMachine<HelperState, HelperTrigger, HelperEffect>>(server, "helper");
                var address = (IPEndPoint)listener.LocalEndpoint;
                first.Connect(address);
                second.Connect(address);
                events.Post(delegate
                {
                    if (!SpinWait.SpinUntil(delegate { return queue.Count > 0; }, 5000))
                        throw new TimeoutException("No admission reached the dispatcher");
                    // Why: A second posted admission would have no timer and no owner in the connection table.
                    SpinWait.SpinUntil(delegate { return queue.Count > 1; }, 500);
                    waiting = queue.Count;
                    helper.Take(HelperTrigger.KeepTimeExpired);
                });
                server.Run();
            }
            bool isClosed = first.Client.Poll(2000000, SelectMode.SelectRead) && first.Available == 0;
            return waiting + " " + (isClosed ? "closed" : "open");
        }
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern uint GetFileAttributesW(string path);

    private static string CheckDocumentName(string path, bool usesWindowsDirectly)
    {
        var target = new TargetFile(path);
        byte[] before = target.Read().Body;
        bool isDone = false;
        bool isMissing = false;
        using (var started = new ManualResetEventSlim())
        {
            Task observer = Task.Factory.StartNew(delegate
            {
                do
                {
                    if (GetFileAttributesW(path) == uint.MaxValue && Marshal.GetLastWin32Error() == 2)
                        isMissing = true;
                    started.Set();
                }
                while (!Volatile.Read(ref isDone));
            }, TaskCreationOptions.LongRunning);
            try
            {
                started.Wait();
                for (int count = 1; count <= 20; count++)
                {
                    byte[] next = Encoding.ASCII.GetBytes("save " + count);
                    if (usesWindowsDirectly)
                    {
                        File.WriteAllBytes(path + ".new", next);
                        File.Replace(path + ".new", path, path + ".old");
                        File.Delete(path + ".old");
                    }
                    else if (target.Save(next, FingerprintOf(before)).Status != 200)
                        return "failed save " + count;
                    before = next;
                }
            }
            finally
            {
                Volatile.Write(ref isDone, true);
                observer.Wait();
            }
        }
        return isMissing ? "gap" : "present";
    }

    private static FileStream HoldForDeletion(string path)
    {
        return new FileStream(path, FileMode.Open, FileSystemRights.Read | FileSystemRights.Delete,
            FileShare.ReadWrite | FileShare.Delete, 4096, FileOptions.None);
    }

    private static string CheckTemporaryRename(string scenario, string path)
    {
        int moves = 0;
        int waits = 0;
        int exchanges = 0;
        FileStream first = null;
        Action<FileStream, byte[], Func<bool>> move = delegate(FileStream file, byte[] destination, Func<bool> isExpired)
        {
            moves++;
            if (first == null) first = file;
            if (!object.ReferenceEquals(first, file) || first.SafeFileHandle.IsClosed)
                throw new InvalidOperationException("The temporary handle changed");
            if (moves == 1 || scenario == "blockedRename")
            {
                string ready = Path.ChangeExtension(file.Name, ".new");
                using (new FileStream(ready, FileMode.CreateNew, FileAccess.Write, FileShare.None, 4096, FileOptions.DeleteOnClose))
                    FileChange.Move(file, destination, isExpired);
                throw new InvalidOperationException("The occupied destination was replaced");
            }
            FileChange.Move(file, destination, isExpired);
        };
        Action<int> wait = delegate(int pauseMs)
        {
            if (pauseMs != 300) throw new InvalidOperationException("Unexpected retry pause");
            waits++;
            if (scenario == "lateRename") Thread.Sleep(3100);
        };
        Action<string, string, string> exchange = delegate(string ready, string targetPath, string oldPath)
        {
            exchanges++;
            if (scenario == "sharedRetries" && exchanges < 3) throw new IOException("The exchange is held");
            File.Replace(ready, targetPath, oldPath);
        };
        var target = new TargetFile(path, exchange, wait, move);
        TimeSpan waited = scenario == "lateRename" ? TimeSpan.FromSeconds(22) : TimeSpan.Zero;
        int status;
        try { status = target.Save(Encoding.ASCII.GetBytes("after"), FingerprintOf(target.Read().Body), waited).Status; }
        catch (IOException) { status = 500; }
        return status + " " + moves + " " + waits + " " + exchanges;
    }

    private static string StatusOfSave(string scenario, string path, int code)
    {
        int tries = 0;
        FileStream heldNewFile = null;
        FileStream heldOldFile = null;
        string displacedPath = null;
        bool isLastRollback = scenario == "lastRollback" || scenario == "lastRollbackChanged";
        bool changesRollback = scenario == "rollbackChanged" || scenario == "lastRollbackChanged";
        Action<string, string, string> replace = delegate(string newPath, string targetPath, string oldPath)
        {
            tries++;
            if (Path.GetExtension(oldPath) != ".old") throw new InvalidOperationException("Unexpected backup name");
            if (scenario == "initialDelete" || scenario == "initialExclusive")
            {
                heldNewFile.Dispose();
                File.Replace(newPath, targetPath, oldPath);
                return;
            }
            if (scenario == "publishedDelete" || scenario == "publishedExclusive" || scenario == "publishedSameBytes")
            {
                File.Replace(newPath, targetPath, oldPath);
                if (scenario == "publishedDelete") heldNewFile = HoldForDeletion(targetPath);
                else if (scenario == "publishedExclusive") heldNewFile = File.Open(targetPath, FileMode.Open, FileAccess.Read, FileShare.None);
                else PutInPlace(targetPath, "after");
                return;
            }
            if (tries == 1 && (scenario == "briefBackup" || scenario == "readableBackup" || scenario == "changedBackup"))
            {
                File.Replace(newPath, targetPath, oldPath);
                displacedPath = oldPath;
                FileShare sharing = scenario == "readableBackup" ? FileShare.Read : FileShare.None;
                heldOldFile = File.Open(oldPath, FileMode.Open, FileAccess.Read, sharing);
                return;
            }
            if (scenario == "unreadableReversal")
            {
                if (tries == 1) PutInPlace(targetPath, "theirs");
                File.Replace(newPath, targetPath, oldPath);
                if (tries == 2) heldNewFile = File.Open(targetPath, FileMode.Open, FileAccess.Read, FileShare.None);
                return;
            }
            if (scenario == "unreadableOccupied")
            {
                File.Move(targetPath, oldPath);
                File.WriteAllText(targetPath, "other");
                heldNewFile = File.Open(targetPath, FileMode.Open, FileAccess.Read, FileShare.None);
                throw new IOException("The target name was taken", code);
            }
            if (scenario == "missingBackup" || scenario == "unreadableBackup")
            {
                PutInPlace(targetPath, "theirs");
                File.Replace(newPath, targetPath, oldPath);
                if (scenario == "missingBackup") File.Move(oldPath, targetPath + ".away");
                else heldOldFile = File.Open(oldPath, FileMode.Open, FileAccess.Read, FileShare.None);
                return;
            }
            if (scenario == "rollback" || scenario == "rollbackBlocked" || isLastRollback || changesRollback)
            {
                if (tries == 1) PutInPlace(targetPath, "theirs");
                if (tries == 2 && isLastRollback) PutInPlace(targetPath, "newest");
                if (tries == 1 || (tries == 2 && isLastRollback))
                {
                    File.Replace(newPath, targetPath, oldPath);
                    return;
                }
                File.Move(targetPath, oldPath);
                displacedPath = oldPath;
                heldNewFile = File.Open(newPath, FileMode.Open, FileAccess.Read, FileShare.Read);
                if (scenario == "rollbackBlocked") heldOldFile = File.Open(oldPath, FileMode.Open, FileAccess.Read, FileShare.Read);
                throw new IOException("interrupted reversal", code);
            }
            if (scenario == "retryChanged" || scenario == "retryReplaced" || scenario == "lateRecovery")
            {
                File.Move(targetPath, oldPath);
                heldNewFile = File.Open(newPath, FileMode.Open, FileAccess.Read, FileShare.Read);
                throw new IOException("interrupted publication", code);
            }
            if (scenario == "intruder" || scenario == "intruders" || scenario == "reclaimed" || scenario == "changedReversal")
            {
                if (tries == 1) PutInPlace(targetPath, "theirs");
                if (tries == 2 && scenario == "intruders") PutInPlace(targetPath, "newest");
                if (tries == 2 && scenario == "changedReversal") File.WriteAllText(newPath, "changed");
                File.Replace(newPath, targetPath, oldPath);
                if (tries == 1 && scenario == "reclaimed") File.WriteAllText(newPath, "later owner");
                return;
            }
            if (scenario == "overtaken")
            {
                File.Replace(newPath, targetPath, oldPath);
                PutInPlace(targetPath, "theirs");
                return;
            }
            if (scenario == "halfway" || scenario == "halfwayBlocked")
            {
                heldNewFile = File.Open(newPath, FileMode.Open, FileAccess.Read, FileShare.Read);
                File.Move(targetPath, oldPath);
                if (scenario == "halfwayBlocked") heldOldFile = File.Open(oldPath, FileMode.Open, FileAccess.Read, FileShare.Read);
                throw new IOException("stopped halfway", code);
            }
            if (scenario == "swept")
            {
                File.Delete(newPath);
                throw new FileNotFoundException("the new file is gone");
            }
            if (scenario == "written" || scenario == "goneWritten") File.WriteAllText(newPath, "half");
            if (scenario == "written" || scenario == "changedBackup") { File.Replace(newPath, targetPath, oldPath); return; }
            if (scenario == "late")
            {
                if (tries == 1)
                {
                    Thread.Sleep(25100);
                    throw new IOException("held until after the save limit", code);
                }
                File.Replace(newPath, targetPath, oldPath);
                return;
            }
            if (scenario == "changed" && tries == 1) File.WriteAllText(newPath, "half");
            if (scenario == "cleanupReplaced" && tries == 1)
            {
                File.Move(newPath, targetPath + ".submitted");
                File.WriteAllText(newPath, "after");
                File.WriteAllText(targetPath, "other");
            }
            if (scenario == "held" && tries < 3) throw new IOException("held", code);
            if (scenario == "held") { File.Replace(newPath, targetPath, oldPath); return; }
            if (scenario == "nameBlocked" || scenario == "cleanupBlocked")
                heldNewFile = File.Open(newPath, FileMode.Open, FileAccess.Read, FileShare.Read);
            if (scenario == "gone" || scenario == "goneWritten" || scenario == "taken" || scenario == "nameBlocked" || scenario == "cleanupBlocked")
                File.Move(targetPath, targetPath + ".away");
            if (scenario == "taken" || scenario == "cleanupBlocked") File.WriteAllText(targetPath, "other");
            throw new IOException("stopped halfway", code);
        };
        TimeSpan waited = scenario == "queued" ? TimeSpan.FromSeconds(26) : TimeSpan.Zero;
        if (scenario == "lateRecovery") waited = TimeSpan.FromSeconds(22);
        Action<int> waitBeforeRetry = null;
        if (scenario == "initialExclusive")
            waitBeforeRetry = delegate { heldNewFile.Dispose(); };
        if (scenario == "initialDelete" || scenario == "publishedDelete")
            waitBeforeRetry = delegate { throw new InvalidOperationException("Delete access blocked a shared read"); };
        if (scenario == "briefBackup" || scenario == "changedBackup")
        {
            waitBeforeRetry = delegate
            {
                if (heldOldFile == null) return;
                heldOldFile.Dispose();
                heldOldFile = null;
                if (scenario == "changedBackup") File.WriteAllText(displacedPath, "changed");
            };
        }
        if (changesRollback)
        {
            waitBeforeRetry = delegate { File.WriteAllText(displacedPath, "changed"); };
        }
        if (scenario == "retryChanged" || scenario == "retryReplaced" || scenario == "lateRecovery")
        {
            waitBeforeRetry = delegate
            {
                string ready = heldNewFile.Name;
                heldNewFile.Dispose();
                if (scenario == "lateRecovery") Thread.Sleep(3100);
                else if (scenario == "retryReplaced")
                {
                    File.Move(ready, path + ".submitted");
                    File.WriteAllText(ready, "after");
                }
                else File.WriteAllText(ready, "half");
            };
        }
        var target = new TargetFile(path, replace, waitBeforeRetry);
        byte[] before = target.Read().Body;
        try
        {
            if (scenario == "initialDelete") heldNewFile = HoldForDeletion(path);
            if (scenario == "initialExclusive") heldNewFile = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.None);
            Answer answer = target.Save(Encoding.ASCII.GetBytes("after"), FingerprintOf(before), waited);
            return answer.Status + " " + tries + (answer.KeptName == null ? "" : " kept " + Path.GetExtension(answer.KeptName));
        }
        catch (Exception error) { return error.GetType().Name + " " + tries; }
        finally
        {
            if (heldNewFile != null) heldNewFile.Dispose();
            if (heldOldFile != null) heldOldFile.Dispose();
        }
    }

    // Summary: The method shall save while another program of the PC has the name of the turn in one of three ways.
    private static string StatusOfSaveWithoutTurn(string scenario, string path)
    {
        var target = new TargetFile(path);
        string fingerprint = FingerprintOf(target.Read().Body);
        string name = "Global\\grsmd-save-" + FingerprintOf(Encoding.UTF8.GetBytes(target.Place.ToUpperInvariant()));
        using (var isTaken = new ManualResetEventSlim())
        using (var isOver = new ManualResetEventSlim())
        {
            Task holder = Task.Factory.StartNew(delegate
            {
                bool isNew;
                var closed = new System.Security.AccessControl.MutexSecurity();
                closed.SetSecurityDescriptorSddlForm("D:P");
                WaitHandle named = scenario == "event" ? (WaitHandle)new EventWaitHandle(false, EventResetMode.ManualReset, name)
                    : scenario == "closed" ? new Mutex(false, name, out isNew, closed) : new Mutex(true, name);
                isTaken.Set();
                isOver.Wait();
                if (scenario == "held") ((Mutex)named).ReleaseMutex();
                named.Dispose();
            }, TaskCreationOptions.LongRunning);
            isTaken.Wait();
            Answer answer = target.Save(Encoding.ASCII.GetBytes("after"), fingerprint);
            Answer second = target.Save(Encoding.ASCII.GetBytes("late"), fingerprint);
            isOver.Set();
            holder.Wait();
            return answer.Status + " " + second.Status;
        }
    }

    // Summary: The method shall keep the next opening of the file, or its deletion alone, waiting until the input ends, as a share does that does not answer.
    private static int HoldOpening(string path, bool isForDeletion)
    {
        // Why: The program keeps its own copy open, and only the second kind of lock allows another open file beside it. The missing share of the deletion breaks it.
        const uint GenericRead = 0x80000000, Overlapped = 0x40000000, RequestBatchOplock = 0x00090008, RequestOplock = 0x00090240;
        const int IsPending = 997;
        using (var file = NativeMethods.CreateFile(path, GenericRead, isForDeletion ? FileShare.Read : FileShare.ReadWrite | FileShare.Delete, IntPtr.Zero, FileMode.Open, Overlapped, IntPtr.Zero))
        {
            var state = new NativeOverlapped();
            IntPtr overlapped = Marshal.AllocHGlobal(Marshal.SizeOf(state));
            Marshal.StructureToPtr(state, overlapped, false);
            uint size;
            IntPtr request = Marshal.AllocHGlobal(12), answer = Marshal.AllocHGlobal(24);
            Marshal.Copy(new[] { 0x000C0001, 3, 1 }, 0, request, 3); // Version 1 and the size 12, then reading and the open file kept, then the request.
            bool isDone = isForDeletion ? DeviceIoControl(file, RequestOplock, request, 12, answer, 24, out size, overlapped)
                : DeviceIoControl(file, RequestBatchOplock, IntPtr.Zero, 0, IntPtr.Zero, 0, out size, overlapped);
            if (isDone || Marshal.GetLastWin32Error() != IsPending) throw new Win32Exception(Marshal.GetLastWin32Error(), "The file cannot be held");
            Console.WriteLine("held");
            Console.In.ReadToEnd();
        }
        return 0;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool DeviceIoControl(Microsoft.Win32.SafeHandles.SafeFileHandle file, uint code, IntPtr input, uint inputSize, IntPtr output, uint outputSize, out uint returned, IntPtr overlapped);

    // Summary: The method shall read a file while another writer fills all of it with one letter after the other, and count the reads that hold two letters.
    private static string OutcomeOfUnsteadyReads(string path)
    {
        const int Size = 400000, Parts = 4, PauseMs = 120, Reads = 40;
        bool isOver = false;
        int mixed = 0;
        File.WriteAllBytes(path, new byte[Size]);
        Task writer = Task.Factory.StartNew(delegate
        {
            using (var file = new FileStream(path, FileMode.Open, FileAccess.Write, FileShare.ReadWrite | FileShare.Delete, 1))
            {
                for (byte letter = 65; !Volatile.Read(ref isOver); letter = (byte)(65 + (letter - 64) % 26))
                {
                    byte[] bytes = Encoding.ASCII.GetBytes(new string((char)letter, Size));
                    file.Position = 0;
                    for (int part = 0; part < Parts; part++)
                    {
                        file.Write(bytes, part * (Size / Parts), Size / Parts);
                        Thread.Sleep(1);
                    }
                    Thread.Sleep(PauseMs);
                }
            }
        }, TaskCreationOptions.LongRunning);
        var target = new TargetFile(path);
        for (int count = 0; count < Reads; count++)
        {
            byte[] body = target.Read().Body;
            if (Array.Exists(body, delegate(byte value) { return value != body[0]; })) mixed++;
            Thread.Sleep(7);
        }
        Volatile.Write(ref isOver, true);
        writer.Wait();
        return "mixed " + mixed;
    }

    // Summary: The method shall do what an editor does that saves by a rename.
    private static void PutInPlace(string path, string content)
    {
        string other = path + ".other";
        File.WriteAllText(other, content);
        File.Replace(other, path, null);
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern uint GetShortPathName(string path, StringBuilder shortPath, uint size);

    private static string StatusOfAliasSaves(string longPath)
    {
        var name = new StringBuilder(32768);
        uint size = GetShortPathName(longPath, name, (uint)name.Capacity);
        if (size == 0) throw new Win32Exception(Marshal.GetLastWin32Error(), "Cannot read the short name of the test file");
        if (size >= name.Capacity) throw new IOException("The test file's short path exceeds the buffer");
        string shortPath = name.ToString();
        if (string.Equals(Path.GetFileName(shortPath), Path.GetFileName(longPath), StringComparison.OrdinalIgnoreCase))
            return "no short name";

        string fingerprint = FingerprintOf(File.ReadAllBytes(longPath));
        var shortTarget = new TargetFile(shortPath);
        Task<Answer> shortSave = null;
        bool didShortSaveFinishDuringReplace = false;
        using (var shortSaveStarted = new ManualResetEventSlim())
        {
            var longTarget = new TargetFile(longPath, delegate(string newPath, string targetPath, string oldPath)
            {
                shortSave = Task.Factory.StartNew(delegate
                {
                    shortSaveStarted.Set();
                    return shortTarget.Save(Encoding.ASCII.GetBytes("from short name"), fingerprint);
                }, CancellationToken.None, TaskCreationOptions.LongRunning, TaskScheduler.Default);
                if (!shortSaveStarted.Wait(3000)) throw new TimeoutException("The short-name save did not start");
                didShortSaveFinishDuringReplace = shortSave.Wait(1000);
                File.Replace(newPath, targetPath, oldPath);
            });

            Answer first = longTarget.Save(Encoding.ASCII.GetBytes("after"), fingerprint);
            if (shortSave == null) throw new InvalidOperationException("The long-name save did not reach replacement");
            return didShortSaveFinishDuringReplace + " " + first.Status + " " + shortSave.GetAwaiter().GetResult().Status;
        }
    }

    private static string FingerprintOf(byte[] bytes)
    {
        using (var sha = System.Security.Cryptography.SHA256.Create()) return Hex.Of(sha.ComputeHash(bytes));
    }
}
