"""Take and give back the lock of a GQA (a Q&A sheet) that several sessions write.

The lock is the file <sheet>.lock beside the sheet (for example
my-topic-qa.md.lock). It holds one line, "<actor> <datetime>", for
example "session-a 2026-10-31T23:05". The actor is the name of the writing
session; gqa.py finish takes and gives back the lock by itself.

  python <skill>/scripts/lock_sheet.py acquire <sheet.md> <actor> [--wait S] [--retry S] [--stale-minutes M]
      create the lock in one step (O_CREAT | O_EXCL), read it back and check
      that it holds this actor's line; while another actor holds a lock,
      retry every --retry seconds (10) for at most --wait seconds (600).
      A lock older than --stale-minutes (10) is stale: the script takes it
      over and prints TOOK-OVER with the old line.
  python <skill>/scripts/lock_sheet.py release <sheet.md> <actor>
      delete the lock only when it holds this actor's line; else refuse.
  python <skill>/scripts/lock_sheet.py status <sheet.md>
      print the lock line and its age, or FREE.

Exit codes: 0 done, 1 refused or error, 2 usage, 3 still busy after --wait.
While older sessions still use <stem>.lock (the name without .md), acquire
also waits for that file; it never creates or deletes it.
"""
import argparse
import datetime
import os
import re
import sys
import time

ACTOR = re.compile(r'^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$')


def lock_path(sheet):
    return sheet + '.lock'


def legacy_path(sheet):
    stem, ext = os.path.splitext(sheet)
    return stem + '.lock' if ext else None


def read_line(path):
    try:
        with open(path, encoding='utf-8') as f:
            return f.readline().rstrip('\r\n')
    except FileNotFoundError:
        return None


def age_seconds(path):
    try:
        return time.time() - os.path.getmtime(path)
    except FileNotFoundError:
        return None


def holder(line):
    return line.split(' ', 1)[0] if line else ''


def try_create(path, line):
    """Create the lock in one step; return True when this call created it."""
    try:
        fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o644)
    except FileExistsError:
        return False
    with os.fdopen(fd, 'w', encoding='utf-8', newline='\n') as f:
        f.write(line + '\n')
        f.flush()
        os.fsync(f.fileno())
    return True


def set_aside(path, expected):
    """Move the lock away and keep it only when it still holds the expected line.

    Returns 'removed' when the lock held the expected line and is gone,
    'changed' when another line had replaced it (the lock is put back),
    or 'missing' when no lock was there.
    """
    aside = '%s.%d.%d.aside' % (path, os.getpid(), time.time_ns())
    try:
        os.rename(path, aside)
    except FileNotFoundError:
        return 'missing'
    except PermissionError:
        return 'changed'
    if read_line(aside) == expected:
        os.remove(aside)
        return 'removed'
    try:
        os.link(aside, path)  # put the other lock back; fails if a new one exists
    except OSError:
        pass
    os.remove(aside)
    return 'changed'


def acquire(sheet, actor, wait, retry, stale):
    path = lock_path(sheet)
    legacy = legacy_path(sheet)
    line = '%s %s' % (actor, datetime.datetime.now().strftime('%Y-%m-%dT%H:%M'))
    deadline = time.monotonic() + wait
    while True:
        if legacy and os.path.exists(legacy):
            other, age = read_line(legacy), age_seconds(legacy)
            if age is not None and age <= stale * 60:
                if time.monotonic() >= deadline:
                    print('BUSY old-style lock %s: %s' % (os.path.basename(legacy), other))
                    return 3
                time.sleep(retry)
                continue
        if try_create(path, line):
            if read_line(path) == line:
                print('OK locked: %s' % line)
                return 0
            print('ERROR the lock holds another line: %s' % read_line(path))
            return 1
        other, age = read_line(path), age_seconds(path)
        if other is None:
            continue  # the holder released it between the two calls
        if age is not None and age > stale * 60:
            if set_aside(path, other) == 'removed':
                print('TOOK-OVER stale lock (%d min): %s' % (age // 60, other))
            continue
        if time.monotonic() >= deadline:
            print('BUSY held by %s' % other)
            return 3
        time.sleep(retry)


def release(sheet, actor):
    path = lock_path(sheet)
    line = read_line(path)
    if line is None:
        print('ERROR no lock to release: %s' % os.path.basename(path))
        return 1
    if holder(line) != actor:
        print('REFUSED the lock belongs to %s' % holder(line))
        return 1
    result = set_aside(path, line)
    if result == 'removed':
        print('OK released: %s' % line)
        return 0
    print('REFUSED the lock changed before release')
    return 1


def status(sheet):
    path = lock_path(sheet)
    line, age = read_line(path), age_seconds(path)
    if line is None:
        print('FREE %s' % os.path.basename(path))
    else:
        print('HELD %s (%d s): %s' % (os.path.basename(path), age, line))
    return 0


def main(argv):
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument('command', choices=('acquire', 'release', 'status'))
    parser.add_argument('sheet')
    parser.add_argument('actor', nargs='?')
    parser.add_argument('--wait', type=float, default=600)
    parser.add_argument('--retry', type=float, default=10)
    parser.add_argument('--stale-minutes', type=float, default=10)
    try:
        args = parser.parse_args(argv[1:])
    except SystemExit:
        print(__doc__.strip())
        return 2
    if args.command == 'status':
        return status(args.sheet)
    if not args.actor or not ACTOR.match(args.actor):
        print('ERROR the actor is a name of letters, digits, _ and - (at most 64)')
        return 2
    if args.command == 'acquire':
        return acquire(args.sheet, args.actor, args.wait, args.retry, args.stale_minutes)
    return release(args.sheet, args.actor)


if __name__ == '__main__':
    sys.exit(main(sys.argv))
