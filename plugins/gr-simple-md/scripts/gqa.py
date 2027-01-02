"""One tool for every step of a GQA (a Q&A sheet that the user answers in place).

  suggest --topic T [--id ID]     propose the folder and the file names
  init <sheet> --title T [...]    settings and the draft of a new sheet
  start <sheet>                   begin a round: back up, make the draft that
                                  you edit, and print only what the user wrote,
                                  each answer with its question and its place in
                                  the draft (nobody has to read the whole sheet)
  finish <sheet>                  end a round: marks, counts, line 1, checks,
                                  then write the sheet and the backups
  check <sheet>                   report what is wrong; write nothing
  status <sheet> [...]            one line per sheet: open questions, saved or not
  said <sheet> <number> "<words>" note an answer that the user gave only in the chat;
                                  start and finish then treat it like one in the sheet
  merge <sheet> [<copy>]          take the answers out of a copy that the user
                                  saved under another name (<name>-u.md)
  open <sheet>                    show the sheet in GRSMD on the user's screen
  move <sheet> <new sheet>        move a sheet with its settings and backups

You edit only the draft (old/<name>.draft.md). finish computes every mark
(U+2753, U+2705, U+1F504), every count, line 1, the two head lines and the
part separators, writes the user's own words into the decision rows, takes the
answered questions out, and refuses a draft that breaks a rule it cannot repair.
While finish runs, it holds the lock <sheet>.lock.

An answer belongs to a question by its area and its number, never by its place
in the file. An answer without its question is shown, not put elsewhere.

Exit codes: 0 done, 1 findings (the sheet stays as it was), 2 usage,
3 another writer holds the lock, 4 the user saved meanwhile (the draft now
holds the new answers; read the printed ones, then run finish again),
5 the user has the sheet and may be writing in it: start made no draft.
"""
import argparse
import collections
import contextlib
import datetime
import difflib
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import unicodedata
import uuid

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.dont_write_bytecode = True
import backup_sheet  # noqa: E402
import lock_sheet  # noqa: E402
import mark_changes as mc  # noqa: E402
from texts import TEXTS  # noqa: E402

ASK, DONE, STAR = '\u2753', '\u2705', '\u2605'
TAG = re.compile(r'^\s*(?:#+\s*)?([A-Z]{0,8}GQA\d*)(?:\s*(U))?\s*$', re.I)
HEADING = re.compile(r'^(#{1,6})[ \t]+(.*?)[ \t]*$')
STATE = re.compile(r'^(?:[\u2753\u2705]\ufe0f?[ \t]*)+')
PART_NAMES = (('decisions', re.compile(r'\u6c7a\u5b9a\u4e8b\u9805|\u78ba\u5b9a\u4e8b\u9805|\u6c7a\u307e\u3063\u305f|^Decisions', re.I)),
              ('questions', re.compile(r'QA|\u8cea\u554f|^Questions', re.I)),
              ('free', re.compile(r'\u81ea\u7531|^Free notes', re.I)))
AREA_COUNT = re.compile(r'[ \t]*(?:[\uff08(]\u2753\ufe0f?[ \t]*\d+[\uff09)]|\u2705\ufe0f?)[ \t]*$')
AREA_ID = re.compile(r'^\[([a-z0-9][a-z0-9-]{0,15})\][ \t]*')
ANSWER = re.compile(r'^\s*(?:\u56de\u7b54|Answer)\s*[:\uff1a]\s*(.*)$')
QUESTION = re.compile(r'^(?:\u554f|Question|Q)\s*\.?\s*([A-Za-z]*\d[A-Za-z0-9]*(?:-\d+)*|[A-Z]+(?:-\d+)+)')
IDS = re.compile(r'(?<![A-Za-z0-9-])([A-Za-z]*\d+(?:-\d+)*|[A-Z]+(?:-\d+)+)(?![A-Za-z0-9-])')
COUNT_LINE = re.compile(r'^(?:\u6b8b\s*\d+|Open:\s*\d+)(?:\s*(?:[\uff08(].*\u2753.*[\uff09)]|\u2705))?\s*$')
INSTRUCTION = re.compile(r'^>\s*(?:\u300c\u56de\u7b54:\u300d\u306e\u5f8c\u308d|Write your answer)')
LEGEND = re.compile(r'^>\s*(?:\u51e1\u4f8b|Legend)')
MADE = re.compile(r'^(?:\u4f5c\u6210|Made|\u66f4\u65b0)')
OPTION_HEAD = re.compile(r'^\**(?:\u9078\u629e|\u9078\u629e\u80a2|\u6848|Option|Choice)s?\**$', re.I)
OPTION_LABEL = re.compile(r'^\**\s*([A-Za-z]|\d+)((?:-\d+)?)(?![A-Za-z0-9])')
RECOMMENDED = re.compile(r'\u63a8\u5968|recommended', re.I)
LISTED_OPTION = re.compile(r'^\s*(?:[-*]\s+)?\**(?:[a-dA-D]\s*[.:\uff1a)\uff09]|(?:\u6848|Option|Plan)\s*[0-9A-Z]\b)')
COUNT_HEAD = re.compile(r'\u56de\u7b54\u6b04|empty|open', re.I)  # the column of counts in the list of areas
RULING_HEAD = re.compile(r'\u88c1\u5b9a|\u5229\u7528\u8005\u306e\u8a00\u8449|Ruling|user\'s words', re.I)
READING = re.compile(r'(?:\u8aad\u307f|\u89e3\u91c8|Read as)\s*[:\uff1a]\s*\S', re.I)
# How an answer reads. Japanese words, in order: "leave it to you", "recommended", "that is fine", "yes".
ACCEPTS = re.compile(r'(?:(?:\u304a)?(?:\u4efb|\u307e\u304b)\u305b(?:\u308b|\u307e\u3059|\u3057\u307e\u3059)?'
                     r'|(?:\u63a8\u5968|\u304a\u3059\u3059\u3081)(?:\u6848)?(?:\u306e)?(?:\u3067|\u3069\u304a\u308a|\u901a\u308a)?(?:\u3067)?(?:\u3088\u3044|\u3044\u3044|\u304a\u9858\u3044\u3057\u307e\u3059)?(?:\u3067\u3059)?'
                     r'|\u305d\u308c\u3067(?:\u3088\u3044|\u3044\u3044)(?:\u3067\u3059)?|\u306f\u3044|ok|yes|up to you|your choice|(?:as )?(?:you )?recommend(?:ed)?)', re.I)
# "is fine", "please" and the like after an option letter: they add nothing.
PLAIN = re.compile(r'(?:\u3067|\u304c|\u306b)?(?:\u3088\u3044|\u3044\u3044|\u826f\u3044|\u3059\u308b|\u3057\u3066(?:\u304f\u3060\u3055\u3044|\u4e0b\u3055\u3044)?|\u3057\u307e\u3059|\u304a\u9858\u3044\u3057\u307e\u3059|ok)?(?:\u3067\u3059|\u306d)?'
                   r'|please|is (?:fine|ok|good)', re.I)
# A question mark, "tell me", "do not understand", "what is", "why".
ASKS = re.compile(r'[?\uff1f]|\u6559\u3048\u3066|\u5206\u304b\u3089|\u308f\u304b\u3089|\u5206\u304b\u308a\u307e\u305b|\u3063\u3066\u4f55|\u3068\u306f\u4f55|\u3069\u3046\u3044\u3046|\u306a\u305c'
                  r'|\b(?:what|why|how|unclear|understand)\b', re.I)
# "maybe", "either", "undecided", "other than", "too expensive".
HEDGES = re.compile(r'\u304b\u306a(?=[\u3001\u3002,.!\u2026\s]|$)|\u304b\u3082|\u305f\u3076\u3093|\u591a\u5206|\u8ff7|\u60a9|\u3069\u3061\u3089\u3067\u3082|\u3069\u3063\u3061\u3067\u3082|\u3069\u308c\u3067\u3082|\u6368\u3066\u304c\u305f'
                    r'|\u4ee5\u5916|\u3067\u306f\u306a|\u3058\u3083\u306a|\u3059\u304e\u308b|\b(?:maybe|perhaps|not sure|either|except|rather)\b', re.I)
KEEP = ('gqa', 'separate', 'other')
TO = ('rulings', 'spec', 'rulings-then-spec', 'other')


# ---------------------------------------------------------------- files

def paths_of(sheet):
    sheet = os.path.abspath(sheet)
    folder, name = os.path.split(sheet)
    stem = os.path.splitext(name)[0]
    old = os.path.join(folder, 'old')
    return {'sheet': sheet, 'folder': folder, 'stem': stem, 'old': old,
            'config': os.path.join(folder, stem + '.gqa.json'),
            'draft': os.path.join(old, stem + '.draft.md'),
            'started': os.path.join(old, stem + '.started.md'),
            'written': os.path.join(old, stem + '.last-written.md'),
            'saved': os.path.join(old, stem + '.owner-saved.md'),
            'chat': os.path.join(old, stem + '.chat.json')}


def read_bytes(path):
    try:
        with open(path, 'rb') as f:
            return f.read()
    except FileNotFoundError:
        return None


def to_lines(data):
    text = data.decode('utf-8-sig').replace('\r\n', '\n').replace('\r', '\n')
    return text.split('\n')


def write_lines(path, lines, like=None):
    """Write UTF-8 text; keep the BOM and the line ending of the bytes in like."""
    eol = '\r\n' if like and like.count(b'\r\n') * 2 > like.count(b'\n') else '\n'
    bom = b'\xef\xbb\xbf' if like and like.startswith(b'\xef\xbb\xbf') else b''
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'wb') as f:
        f.write(bom + eol.join(trim_end(lines) + ['']).encode('utf-8'))


def trim_end(lines):
    end = len(lines)
    while end and not lines[end - 1].strip():
        end -= 1
    return lines[:end]


def load_config(p):
    data = read_bytes(p['config'])
    return json.loads(data.decode('utf-8-sig')) if data else None


def save_config(p, config):
    with open(p['config'], 'w', encoding='utf-8', newline='\n') as f:
        json.dump(config, f, ensure_ascii=False, indent=2)
        f.write('\n')


def guess_config(p, lines):
    """Settings for a sheet that an earlier version of the skill wrote."""
    head = lines[:12]
    m = next((tag for line in head if (tag := TAG.fullmatch(line))), None)
    if m is None:
        m = re.search(r'(?:\u884c\u76ee\u306e|cut|copy|add U to)\s*([A-Z]{0,8}GQA\d*)',
                      '\n'.join(head), re.I)
    gqa = m.group(1).upper() if m else 'GQA'
    japanese = any(re.match(r'\s*\u56de\u7b54\s*[:\uff1a]', line) for line in lines)
    return {'id': gqa, 'language': 'ja' if japanese else 'en', 'keep': 'gqa', 'asked': False,
            'told_paths': True}


def resolve(p, path):
    return os.path.normpath(os.path.join(p['folder'], path)) if path else None


# ------------------------------------------------------------ structure

def bare_map(lines):
    """The lines without the tag, the change marks and the note lines, and the
    index in lines of each line that stays."""
    kept, _, _, origin = mc.drop_notes(lines, [])
    kinds, blocks = mc.classify(kept)
    kept = mc.strip_all(kept, kinds, blocks)
    start = 0
    while start < len(kept) and (not kept[start].strip() or TAG.match(kept[start])):
        start += 1
    kept = trim_end(kept[start:])
    return kept, origin[start:start + len(kept)]


def bare(lines):
    return bare_map(lines)[0]


def part_heads(lines, kinds):
    """{part name: index of its ## heading}, the first heading that fits each name."""
    found = {}
    for i, line in enumerate(lines):
        m = HEADING.match(line) if kinds[i] == 'text' else None
        if m and len(m.group(1)) == 2:
            title = STATE.sub('', m.group(2))
            for name, pattern in PART_NAMES:
                if name not in found and pattern.search(title):
                    found[name] = i
                    break
    return found


def is_rule(line):
    return bool(mc.RULE.match(line))


def join_rows(lines, words):
    """Give a decision row that stands alone its table: the one right above it, or a new head."""
    kinds = mc.classify(lines)[0]
    heads = part_heads(lines, kinds)
    start, stop = heads.get('decisions', 0), heads.get('questions', 0)
    out, above = lines[:start], None  # above: the first cell of the table that the last text line belongs to
    for i in range(start, len(lines)):
        line = lines[i]
        row = i < stop and kinds[i] == 'text' and mc.is_table_row(line)
        if row and not (out and mc.is_table_row(out[-1])):  # the first row after something else
            cells = mc.split_row(line)[1]
            follows_head = i + 1 < stop and mc.is_table_row(lines[i + 1]) and mc.is_separator(mc.split_row(lines[i + 1])[1])
            if ids_in(cells[0]) and not follows_head:
                if above and re.match(r'^\**(?:\u554f|Question)', above):
                    while not out[-1].strip():
                        out.pop()
                elif len(cells) == 3:
                    out += words['decision_head']
        out.append(line)
        if row:
            j = len(out) - 1
            while j and mc.is_table_row(out[j - 1]):
                j -= 1
            above = mc.split_row(out[j])[1][0]
        elif line.strip():
            above = None
    return out


def structure(lines, config):
    """Repair the form that carries no meaning: separators, head lines, tables, spacing."""
    words = TEXTS[config['language']]
    lines = join_rows(lines, words)
    kinds = mc.classify(lines)[0]
    heads = part_heads(lines, kinds)
    free = heads.get('free', len(lines))
    starts = set(heads.values())
    out = []
    for i, line in enumerate(lines):
        if heads.get('questions', free) < i < free and kinds[i] == 'text' and HEADING.match(line):
            while not out[-1].strip() or is_rule(out[-1]):
                out.pop()  # a rule between two questions would read as an answer
            out.append('')
        if i in starts:
            while out and (not out[-1].strip() or is_rule(out[-1])):
                out.pop()
            out += ['', mc.PART, '']
        elif i < free and kinds[i] == 'text' and line.strip() == mc.PART:
            line = '---'
        if i < free and kinds[i] == 'text' and mc.is_table_row(line):
            indent, cells = mc.split_row(line)
            if mc.is_separator(cells) and any(not c.startswith(':') or c.endswith(':') for c in cells):
                line = indent + '|' + '|'.join([':---'] * len(cells)) + '|'
        if i < free and kinds[i] == 'text' and not line.strip() and out and not out[-1].strip():
            continue  # one blank line is enough
        out.append(line)
    out = head_lines(out, config, words)
    if 'free' in heads and not any(ANSWER.match(l) for l in out[part_heads(out, mc.classify(out)[0])['free']:]):
        out = trim_end(out) + ['', words['answer']]
    return trim_end(answer_spacing(lift_text(out)))


def lift_text(lines):
    """Move a text between the options and the empty answer field above the options."""
    model = Model(lines)
    out = list(lines)
    for block in reversed(model.blocks):
        table = options_table(model, block) if block.field is not None and not block.answer else None
        if table is None:
            continue
        first, rows, _ = table
        end = rows[-1][0] + 1
        text = [n for n in range(end, block.field) if lines[n].strip()]
        if text:
            out[first:block.field] = lines[text[0]:text[-1] + 1] + [''] + lines[first:end] + ['']
    return out


def head_lines(lines, config, words):
    """The instruction and the legend right under the title."""
    kinds = mc.classify(lines)[0]
    heads = part_heads(lines, kinds)
    end = min(heads.values()) if heads else len(lines)
    legend = next((l for l in lines[:end] if LEGEND.match(l)), words['legend'])
    if not legend.startswith(words['legend']):
        legend = words['legend']  # a longer legend that starts the same way stays
    kept = [l for i, l in enumerate(lines) if i >= end or not (INSTRUCTION.match(l) or LEGEND.match(l))]
    title = next((i for i, l in enumerate(kept[:end]) if l.startswith('# ')), None)
    if title is None:
        return lines
    rest = title + 1
    while rest < len(kept) and not kept[rest].strip():
        rest += 1
    tag = config['id']
    instruction = words['instruction'].format(tag=tag, done_tag=tag + 'U')
    return kept[:title + 1] + ['', instruction, legend, ''] + kept[rest:]


def answer_spacing(lines):
    """One blank line between an options table and its answer field."""
    kinds = mc.classify(lines)[0]
    out = []
    for i, line in enumerate(lines):
        if kinds[i] == 'text' and ANSWER.match(line):
            j = len(out)
            while j and not out[j - 1].strip():
                j -= 1
            if j and mc.is_table_row(out[j - 1]):
                out = out[:j] + ['']
        out.append(line)
    return out


# ---------------------------------------------------------------- model

class Block:
    """A heading of the questions part (or the free notes) with its answer field."""

    def __init__(self, head, end, level, title, area):
        self.head, self.end, self.level, self.area = head, end, level, area
        self.mark = ASK if title.startswith(ASK) else DONE if title.startswith(DONE) else ''
        self.title = STATE.sub('', title)
        m = QUESTION.match(self.title)
        self.id = m.group(1) if m else None
        self.field = None  # index of the answer line
        self.answer = ''

    @property
    def name(self):
        where = '[%s] ' % self.area if self.area else ''
        return where + (self.title[:40] or 'line %d' % (self.head + 1))


class Model:
    def __init__(self, lines):
        self.lines = lines
        self.kinds = mc.classify(lines)[0]
        self.heads = part_heads(lines, self.kinds)
        order = [self.heads.get(name) for name, _ in PART_NAMES]
        self.complete = None not in order and order == sorted(order)
        self.blocks, self.areas, self.free = [], [], None
        self.head_end = min(self.heads.values()) if self.heads else len(lines)
        if self.complete:
            self.read_questions(order[1] + 1, order[2])
            self.free = Block(order[2], len(lines), 2, HEADING.match(lines[order[2]]).group(2), None)
            self.read_answer(self.free)

    def read_questions(self, start, stop):
        heads = []
        area = None
        for i in range(start, stop):
            m = HEADING.match(self.lines[i]) if self.kinds[i] == 'text' else None
            if not m:
                continue
            level, title = len(m.group(1)), m.group(2)
            plain = STATE.sub('', title)
            question = bool(QUESTION.match(plain)) or title[:1] in (ASK, DONE)
            if level == 3 and not question:
                area = area_key(title)
                self.areas.append((i, area))
                heads.append((i, level, None, area, True))
            else:
                heads.append((i, level, title, area, question))
        for n, (i, level, title, owner, question) in enumerate(heads):
            if title is None:
                continue
            end = stop
            for k, deeper, other, _, asks in heads[n + 1:]:
                if other is None or asks or deeper <= level:
                    end = k
                    break
            while end > i + 1 and (not self.lines[end - 1].strip() or is_rule(self.lines[end - 1])):
                end -= 1
            block = Block(i, end, level, title, owner)
            self.read_answer(block)
            self.blocks.append(block)

    def read_answer(self, block):
        for i in range(block.head + 1, block.end):
            m = ANSWER.match(self.lines[i]) if self.kinds[i] == 'text' else None
            if m:
                block.field = i
                block.answer = '\n'.join([m.group(1)] + self.lines[i + 1:block.end]).strip()
                return

    def tables(self, start, stop):
        """(first line, rows of cells) of each table; the separator row left out."""
        found, rows, first = [], [], None
        for i in list(range(start, stop)) + [None]:
            if i is not None and self.kinds[i] == 'text' and mc.is_table_row(self.lines[i]):
                cells = mc.split_row(self.lines[i])[1]
                first = i if first is None else first
                if not mc.is_separator(cells):
                    rows.append((i, cells))
            elif rows:
                found.append((first, rows))
                rows, first = [], None
        return found

    def answer_rows(self):
        """Rows of a table that holds one question per row: (index, cells, answer, area, answer column)."""
        found = []
        if not self.complete:
            return found
        for first, rows in self.tables(self.heads['questions'], self.heads['free']):
            column = next((n for n, c in enumerate(rows[0][1])
                           if n and re.match(r'^\**(?:\u56de\u7b54|Answer)\**$', c)), None)
            if column is None:
                continue
            area = None
            for i, key in self.areas:
                if i < first:
                    area = key
            for i, cells in rows[1:]:
                cells = cells + [''] * (column + 1 - len(cells))
                found.append((i, cells, cells[column], area, column))
        return found

    def decisions(self, head_is=None):
        """(line index, area, cells, column of the user's words or None) of each decision row;
        with head_is, only those of the tables that have exactly this head."""
        found = []
        if not self.complete:
            return found
        start, stop = self.heads['decisions'], self.heads['questions']
        areas = [(i, area_key(HEADING.match(self.lines[i]).group(2))) for i in range(start, stop)
                 if self.kinds[i] == 'text' and self.lines[i].startswith('### ')]
        for first, rows in self.tables(start, stop):
            area = None
            for i, key in areas:
                if i < first:
                    area = key
            head = rows[0][1]
            whole = re.match(r'^\**(?:\u554f|Question)', head[0])  # else only the rows that name a question
            if head_is and head != head_is:
                continue
            column = next((n for n, c in enumerate(head) if n and RULING_HEAD.search(c)),
                          len(head) - 1 if len(head) > 2 else None)
            found += [(i, area, cells + [''] * (len(head) - len(cells)), column) for i, cells in rows[1:]
                      if whole or ids_in(cells[0])]
        return found

    def open_questions(self, area=None, every=True):
        rows = [r for r in self.answer_rows() if not r[2]]
        return (sum(1 for b in self.blocks if b.field is not None and not b.answer and (every or b.area == area))
                + sum(1 for r in rows if every or r[3] == area))


def area_key(title):
    """The id of an area heading, or its name when it has no id."""
    title = AREA_COUNT.sub('', STATE.sub('', title)).strip()
    m = AREA_ID.match(title)
    return m.group(1) if m else re.split(r'[\uff08(]', title)[0].strip() or title


def area_names(model):
    """{id or name of an area: its key}, for the handwritten list of areas at the head."""
    known = {}
    for i, area in model.areas:
        title = AREA_COUNT.sub('', STATE.sub('', HEADING.match(model.lines[i]).group(2))).strip()
        known[area] = area
        m = AREA_ID.match(title)
        if m:
            known[area_key(title[m.end():])] = area
    return known


def list_findings(model):
    """Rows of the list of areas whose count finish cannot set, since no area has their name."""
    bad, known = [], area_names(model)
    for _, rows in model.tables(0, model.head_end):
        if len(rows[0][1]) < 2 or not COUNT_HEAD.search(rows[0][1][1]):
            continue
        for _, cells in rows[1:]:
            m = re.match(r'^\d+', cells[1]) if len(cells) > 1 else None
            if m and int(m.group(0)) and area_key(cells[0]) not in known:
                bad.append((None, 'the list of areas says %s empty fields for "%s", but the questions part has no '
                                  'area of that name: use the name of the area, or write 0' % (m.group(0), cells[0][:40])))
    return bad


def ids_in(cell):
    """The question ids that a decision row names before its colon."""
    if not re.match(r'^\**\s*(?:\u554f|Question|Q)', cell):
        return []
    return IDS.findall(re.split(r'[:\uff1a]', cell, maxsplit=1)[0])


def family(number):
    """'3-2' -> ('3', (2,)), 'R-1-2' -> ('R-1', (2,)): the first question and the follow-up."""
    parts = number.split('-')
    keep = 1 if re.search(r'\d', parts[0]) else 2
    return '-'.join(parts[:keep]), tuple(int(n) for n in parts[keep:])


def follows(later, earlier):
    a, b = family(later), family(earlier)
    return a[0] == b[0] and a[1] > b[1]


def next_number(number, known):
    """The number of the next follow-up."""
    root, _ = family(number)
    used = [family(k)[1][0] for k in known if k and family(k)[0] == root and family(k)[1]]
    return '%s-%d' % (root, max(used + [1]) + 1)


# ---------------------------------------------------------------- state

def set_state(lines, config):
    """Compute every open / answered mark and every count from the answer fields."""
    model = Model(lines)
    if not model.complete:
        return lines
    words = TEXTS[config['language']]
    out = list(lines)
    for block in model.blocks + [model.free]:
        hashes = '#' * block.level + ' '
        if block.field is not None:
            out[block.head] = hashes + (DONE if block.answer else ASK) + ' ' + block.title
        elif block.mark == ASK and block.id is None:
            out[block.head] = hashes + block.title  # a heading that asks nothing
    for i, cells, answer, _, _ in model.answer_rows():
        first = (DONE if answer else ASK) + ' ' + STATE.sub('', cells[0])
        out[i] = mc.join_row('', [first] + cells[1:])
    counts, known = {}, area_names(model)
    for i, area in model.areas:
        n = counts[area] = model.open_questions(area, every=False)
        name = AREA_COUNT.sub('', HEADING.match(lines[i]).group(2))
        out[i] = '### ' + name + (words['area_count'].format(n=n) if n else ' ' + DONE)
    for _, rows in model.tables(0, model.head_end):  # the list of areas at the head
        for i, cells in rows[1:]:
            key = known.get(area_key(cells[0]))
            m = re.match(r'^\d+', cells[1]) if len(cells) > 1 else None
            if m and key in counts and int(m.group(0)) != counts[key]:
                out[i] = mc.join_row('', [cells[0], str(counts[key]) + cells[1][m.end():]] + cells[2:])
    free = 0 if model.free.answer else 1
    total = model.open_questions() + free
    count = words['count'].format(n=total) if total else words['count_zero']
    at = [i for i in range(model.head_end) if model.kinds[i] == 'text' and COUNT_LINE.match(out[i])]
    if at:
        out[at[0]] = count
        for i in reversed(at[1:]):
            del out[i]
        return out
    legend = next((i for i in range(model.head_end) if LEGEND.match(out[i])), None)
    if legend is None:
        return out
    where = legend + 1
    follow = next((i for i in range(where, model.head_end) if out[i].strip()), None)
    if follow is not None and MADE.match(out[follow]):
        where = follow + 1
    return out[:where] + ['', count] + ([''] if out[where:where + 1] != [''] else []) + out[where:]


def neutral(lines, config):
    """The form for a three-way merge: no answers, and computed marks and counts cannot differ."""
    out = []
    for line in set_state(with_answers(structure(bare(lines), config), {}), config):
        if COUNT_LINE.match(line):
            line = TEXTS[config['language']]['count_zero']
        elif line.startswith('### '):
            line = AREA_COUNT.sub('', line)
        out.append(line)
    return out


def answer_places(model):
    """{key: (answer, block or table row)} of every answer field, and the keys that appear twice.

    The key names the question by its area and number (or title), never by its place."""
    found, twice = {}, set()
    places = [(('q', b.area, b.id or b.title), b.answer, b) for b in model.blocks if b.field is not None]
    places += [(('r', row[3], STATE.sub('', row[1][0])), row[2], row) for row in model.answer_rows()]
    if model.free and model.free.field is not None:
        places.append((('free',), model.free.answer, model.free))
    for key, answer, place in places:
        if key in found:
            twice.add(key)
        found[key] = (answer, place)
    return found, twice


def answers_of(lines):
    return {key: answer for key, (answer, _) in answer_places(Model(lines))[0].items()}


def field_lines(line, answer):
    """An answer field that holds this answer."""
    label = re.match(r'^\s*(?:\u56de\u7b54|Answer)\s*[:\uff1a]', line).group(0)
    first, *more = answer.split('\n')
    return [(label + ' ' + first).rstrip()] + more


def with_answers(lines, answers):
    """The lines with exactly these answers ({key: text}); every other field is empty."""
    model = Model(lines)
    out = list(lines)
    places = answer_places(model)[0]
    for i, cells, _, area, column in model.answer_rows():
        key = ('r', area, STATE.sub('', cells[0]))
        out[i] = mc.join_row('', cells[:column] + [answers.get(key, '')] + cells[column + 1:])
    blocks = [(('q', b.area, b.id or b.title), b) for b in model.blocks if b.field is not None]
    if ('free',) in places:
        blocks.append((('free',), model.free))
    for key, b in sorted(blocks, key=lambda pair: -pair[1].field):
        out[b.field:b.end] = field_lines(lines[b.field], answers.get(key, ''))
    return out


def chunks(lines):
    """{key: lines} in the order of the sheet: one chunk per question, area and part."""
    model = Model(lines)
    heads = {b.head: ('q', b.area, b.id or b.title) for b in model.blocks}
    part, found, key = 'head', {}, ('head',)
    found[key] = []
    for i, line in enumerate(lines):
        m = HEADING.match(line) if model.kinds[i] == 'text' else None
        if m and (i in heads or 2 <= len(m.group(1)) <= 3):
            if len(m.group(1)) == 2 and i in model.heads.values():
                part = next(name for name, at in model.heads.items() if at == i)
                key = ('part', part)
            else:
                key = heads.get(i) or ('area', part, area_key(m.group(2)))
            while key in found:
                key += ('again',)
            found[key] = []
        found[key].append(line)
    for key, body in found.items():
        while body and (not body[-1].strip() or body[-1].strip() == mc.PART):
            body.pop()
    return found


def merge_sheets(base, ours, theirs):
    """Merge two edits of a sheet question by question; the order is that of ours."""
    b, o, t = chunks(base), chunks(ours), chunks(theirs)
    merged, conflicts = {}, []
    for key, mine in o.items():
        if key in t:
            if key in b:
                merged[key], more = merge3(b[key], mine, t[key])
                conflicts += more
            else:
                merged[key] = mine
                if mine != t[key]:
                    conflicts.append((mine, t[key]))
        elif key not in b or mine != b[key]:
            merged[key] = mine
            if key in b:
                conflicts.append((mine, []))
    order, before = list(merged), None
    for key, text in t.items():
        if key not in o:
            if key not in b:
                merged[key] = text
                order.insert(order.index(before) + 1 if before in order else 0, key)
            elif text != b[key]:
                conflicts.append(([], text))
        before = key if key in order else before
    return [line for key in order for line in merged[key] + ['']], conflicts


def merge_meanwhile(started, draft, live, config):
    """The draft with what others wrote into the sheet since it was started.

    Returns the merged lines, the conflicts, and the answers that found no question
    in the draft: (question, answer, why). They are in no field of the merged lines."""
    texts = [structure(bare(x), config) for x in (started, draft, live)]
    merged, conflicts = merge_sheets(*[neutral(x, config) for x in (started, draft, live)])
    old, mine, new = [answers_of(x) for x in texts]
    seen, asked = chunks(neutral(live, config)), chunks(merged)
    places, twice = answer_places(Model(merged))
    twice = twice | answer_places(Model(texts[2]))[1]
    lost = []
    for key, answer in new.items():
        if answer == old.get(key, ''):
            continue
        why = None
        if key == ('free',):
            if old.get(key) and answer.startswith(old[key]) and not mine.get(key):
                answer = answer[len(old[key]):].strip()  # the earlier notes are handled already
        elif key in twice:
            why = 'this question number appears twice'
        elif key not in places:
            why = 'your draft no longer has this question'
        elif key[0] == 'q' and seen.get(key) != asked.get(key):
            why = 'your draft asks this question in other words than the user read'
        if why:
            lost.append((key, answer, why))
        else:
            mine[key] = answer
    return with_answers(merged, mine), conflicts, lost


def key_name(key):
    return 'the free notes' if key == ('free',) else ('[%s] ' % key[1] if key[1] else '') + key[2]


def merge3(base, ours, theirs):
    """Merge two edits of base. Where both changed one place, ours stays and the
    place is reported as (our lines, their lines)."""
    edits = []
    for side, new in ((0, ours), (1, theirs)):
        for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, base, new, autojunk=False).get_opcodes():
            if tag != 'equal':
                edits.append((i1, i2, side, new[j1:j2]))
    edits.sort(key=lambda e: (e[0], e[1]))
    groups = []
    for e in edits:
        if groups and (e[0] < groups[-1][1] or (e[0] == e[1] == groups[-1][1] == groups[-1][0])):
            groups[-1][1] = max(groups[-1][1], e[1])
            groups[-1][2].append(e)
        else:
            groups.append([e[0], e[1], [e]])
    out, at, conflicts = [], 0, []
    for start, end, members in groups:
        out += base[at:start]
        versions = []
        for side in (0, 1):
            text, pos = [], start
            mine = [e for e in members if e[2] == side]
            for i1, i2, _, new in mine:
                text += base[pos:i1] + new
                pos = i2
            versions.append((bool(mine), text + base[pos:end]))
        if versions[0][0] and versions[1][0] and versions[0][1] != versions[1][1]:
            conflicts.append((versions[0][1], versions[1][1]))
        out += versions[0][1] if versions[0][0] else versions[1][1]
        at = end
    return out + base[at:], conflicts


# ---------------------------------------------- answers given in the chat

def load_chat(p):
    data = read_bytes(p['chat'])
    return json.loads(data.decode('utf-8')) if data else []


def save_chat(p, notes):
    os.makedirs(p['old'], exist_ok=True)
    with open(p['chat'], 'w', encoding='utf-8', newline='\n') as f:
        json.dump(notes, f, ensure_ascii=False, indent=1)
        f.write('\n')


def with_chat(lines, draft, p):
    """The user's last save with the answers of the chat in it, for the checks of finish.

    Returns the lines, {(area, number)} of the answers that count from the chat, and
    [(number, chat answer, sheet answer, chat counts)] of those that differ. The newer one counts."""
    notes, used, clashes = load_chat(p), set(), []
    out, titles = list(lines), {(b.area, b.id): b.title for b in Model(draft).blocks if b.id}
    for note in notes:
        area, number, answer = note['area'], note['number'], note['answer']
        model = Model(out)
        block = next((b for b in model.blocks if b.area == area and b.id == number), None)
        if block and block.answer and squash(block.answer) != squash(answer):
            clashes.append((number, answer, block.answer, not note.get('older')))
        if block and block.answer and note.get('older'):
            continue
        used.add((area, number))
        if block and block.field is not None:
            out[block.field:block.end] = field_lines(out[block.field], answer)
            continue
        stop = model.heads['free']  # the question was asked in the chat only
        heads = [i for i, _ in model.areas] + [stop]
        at = next((heads[n + 1] for n, (_, key) in enumerate(model.areas) if key == area), stop)
        label = '\u56de\u7b54:' if re.search('[\u3040-\u30ff]', '\n'.join(lines)) else 'Answer:'
        out[at:at] = ['#### ' + titles.get((area, number), '\u554f %s. (chat)' % number), ''] + field_lines(label, answer) + ['']
    return out, used, clashes


def clash_line(clash, config):
    number, chat, sheet, chat_counts = clash
    return TEXTS[config['language']]['clash'].format(
        id=number, chat=one_line(chat), sheet=one_line(sheet), taken=one_line(chat if chat_counts else sheet))


def cmd_said(args):
    """Note an answer that the user gave in the chat, word for word."""
    p = paths_of(args.sheet)
    live = read_bytes(p['sheet'])
    config = load_config(p)
    if live is None or config is None:
        print('ERROR no such sheet, or no settings yet: %s' % p['sheet'])
        return 2
    m = QUESTION.match(args.number) or re.match(r'^([A-Za-z]*\d+(?:-\d+)*|[A-Z]+(?:-\d+)+)$', args.number)
    if not m or not args.words.strip():
        print('ERROR said <sheet> <number of the question> "<the user\'s words>"; a question asked in the chat takes the next free number')
        return 2
    number, model = m.group(1), Model(bare(to_lines(live)))
    if not model.complete:
        print('ERROR the sheet does not have the three parts: decisions, questions, free notes')
        return 2
    known = [area for _, area in model.areas]
    homes = {b.area for b in model.blocks if b.id == number} | {
        area for _, area, cells, _ in model.decisions() if number in ids_in(cells[0])}
    if args.area and args.area not in known:
        print('ERROR the sheet has no area [%s]; it has: %s' % (args.area, ', '.join(known) or 'none'))
        return 2
    if not args.area and known and len(homes) != 1:
        print('ERROR name the area of this question: --area <%s>' % '|'.join(known))
        return 2
    area = args.area or (homes.pop() if homes else None)
    block = next((b for b in model.blocks if b.area == area and b.id == number), None)
    notes = [n for n in load_chat(p) if (n['area'], n['number']) != (area, number)]
    note = {'area': area, 'number': number, 'answer': args.words.strip(), 'at': time.time()}
    if args.older:
        note['older'] = True
    save_chat(p, notes + [note])
    print('NOTED   %s: "%s"' % (args.number, one_line(note['answer'])))
    numbers = [b.id for b in model.blocks if b.id]
    print('     -> ' + advice(*reading(note['answer'], option_names(model, block) if block and block.field is not None else []),
                              next_number(number, numbers + [number]), label(number, config)))
    if block and block.answer and squash(block.answer) != squash(note['answer']):
        print('DIFFERS the sheet says "%s". The newer answer counts: %s' % (one_line(block.answer), (
            'the one in the sheet' if args.older else 'the one in the chat (if the user saved the sheet after they wrote '
            'this in the chat, run said again with --older)')))
    if any(area == a and number in ids_in(cells[0]) for _, a, cells, _ in model.decisions()):
        print('     It changes an earlier decision: rewrite the decision text in that row too')
    if number not in numbers and not homes and not block:
        print('     The question stands only in the chat: write no question into the sheet, only the decision row')
    print('The sheet is untouched. When the user is done, go on with: start "%s"' % args.sheet)
    return 0


# --------------------------------------------------------------- checks

def options_table(model, block):
    """(first line, rows, label matches) of the options of a question, or None."""
    chosen = None
    for first, rows in model.tables(block.head + 1, block.field):
        labels = [OPTION_LABEL.match(cells[0]) for _, cells in rows[1:]]
        if OPTION_HEAD.match(rows[0][1][0]) or (labels and all(labels) and len(rows[0][1]) == 2):
            chosen = (first, rows, labels)
    return chosen


def option_names(model, block):
    table = options_table(model, block)
    return [(m.group(1) + m.group(2)).lower() for m in table[2] if m] if table else []


def reading(answer, names):
    """(kind, option) of an answer. Kinds:
    choice   an option, nothing more        words    an option and more words
    accept   leaves it to the recommendation  own      a choice that the options do not hold
    unclear  reads in more than one way     question asks back    missing  names no known option"""
    text = unicodedata.normalize('NFKC', answer).strip()
    text = re.sub(r'^[\s\u300c\u300e"\'(*]+', '', text)
    text = re.sub(r'^(?:\u6848|\u9078\u629e\u80a2?|option|plan)\s*(?=[A-Za-z0-9]\b)', '', text, flags=re.I)
    ends = ' \t\n\u3002\u3001.,:;!)*"\'\u300d\u300f'
    if ACCEPTS.fullmatch(text.strip(ends)):
        return 'accept', names[0] if names else None
    m = re.match(r'^([a-hA-H]|\d+)((?:-\d+)?)(?![A-Za-z0-9])', text)
    option = (m.group(1) + m.group(2)).lower() if m else None
    rest = text[m.end():].strip(ends) if m else text
    asks, hedges = ASKS.search(rest), HEDGES.search(rest)
    if option in names:
        others = [n for n in names if n != option and re.search(r'(?<![A-Za-z0-9])%s(?![A-Za-z0-9])' % n, rest, re.I)]
        about = re.match(r'^(?:\u306f|\u3060\u3068|\u3063\u3066|\u306e|\u3068)', rest)  # "a is ...", "a means ..."
        if not rest or PLAIN.fullmatch(rest):
            return 'choice', option
        return ('unclear' if asks or hedges or others or about else 'words'), option
    if asks:
        return 'question', None
    if hedges:
        return 'unclear', None
    if option and not rest and names:
        return 'missing', option
    if option and names:
        return 'own', option
    return ('unclear' if names else 'words'), None


def label(number, config):
    """A question as a decision row names it."""
    return ('\u554f ' if config['language'] == 'ja' else 'Question ') + number


def advice(kind, option, follow, name):
    """What to do with an answer of this kind; name is the question as its row names it."""
    row = 'add a decision row for "%s:"; leave its last cell empty' % name
    return {
        'choice': 'chose %s: %s' % (option, row),
        'words': '%s: %s; the decision must hold all of their words'
                 % ('chose %s with more words' % option if option else 'an answer in free words', row),
        'accept': 'leaves it to you: take your recommendation%s; %s' % (' (%s)' % option if option else '', row),
        'own': 'their own choice, not in your options: take it as they say it, do not ask again; ' + row,
        'missing': 'names option %s, and the question has none: ask again as %s' % (option, follow),
        'unclear': 'reads in more than one way: ask again as %s; only if one reading fits every word, add a decision '
                   'row whose last cell says "\u8aad\u307f: ..." (or "Read as: ...") in one line' % follow,
        'question': 'asks back: answer it in a new question %s' % follow}[kind]


def options_findings(model, block):
    """Findings and warnings about the options of one open question."""
    bad, warn = [], []
    table = options_table(model, block)
    if table is None:
        listed = [i for i in range(block.head + 1, block.field)
                  if model.kinds[i] == 'text' and LISTED_OPTION.match(model.lines[i])]
        if len(listed) >= 2:
            bad.append('write the options as a table with the rows a, b, c')
        else:
            warn.append('no options; fine only when the question offers no choice')
        return bad, warn
    _, rows, labels = table
    names = [m.group(1) + m.group(2) if m else '?' for m in labels]
    letters = [n[0] for n in names]
    good = all(re.match(r'^[a-z](-\d+)?$', n) for n in names) and len(set(names)) == len(names)
    if good:
        seen = sorted(set(letters))
        good = letters == sorted(letters) and seen == [chr(ord('a') + n) for n in range(len(seen))]
    if not good:
        bad.append('name the options a, b, c in this order (now: %s)' % ', '.join(names))
    if len(names) < 2:
        bad.append('offer at least 2 options')
    elif len(names) > 4:
        warn.append('%d options; 2 to 4 are easier to answer' % len(names))
    advised = [n for n, (_, cells) in enumerate(rows[1:]) if RECOMMENDED.search(cells[0])]
    if advised != [0]:
        bad.append('mark option a, and only a, as recommended (put your recommendation first)')
    text = [i for i in range(block.head + 1, rows[0][0]) if model.lines[i].strip()]
    if not text:
        warn.append('no scene above the options; say when the user meets this')
    return bad, warn


def open_follow_ups(model, area, number):
    """The open follow-ups of a question, the first one first."""
    found = [b for b in model.blocks if b.area == area and b.field is not None and not b.answer
             and b.id and follows(b.id, number)]
    return sorted(found, key=lambda b: family(b.id)[1])


def has_follow_up(model, block):
    if block.id:
        return bool(open_follow_ups(model, block.area, block.id))
    for b in model.blocks[model.blocks.index(block) + 1:]:
        if b.level <= block.level or b.area != block.area:
            return False
        if b.field is not None and not b.answer:
            return True
    return False


def squash(text):
    return re.sub(r'[\s/\\]+', '', text)


def spoken(text):
    """The words alone, to find a quotation that was set in other quotation marks."""
    return re.sub(r'[\u300c\u300d\u300e\u300f"\']', '', squash(text))


def one_line(answer):
    """An answer as it stands in a table cell or in a sentence."""
    text = ' / '.join(line.strip() for line in answer.split('\n') if line.strip())
    return re.sub(r'(?<!\\)\|', r'\\|', text)


def leading_quote(cell):
    """The length of the quotation that a cell starts with, or 0."""
    depth = 0
    if cell.startswith('"'):
        return cell.find('"', 1) + 1
    for i, c in enumerate(cell):
        depth += (c == '\u300c') - (c == '\u300d')
        if depth == 0:
            return i + 1 if i else 0
    return 0


def ruling_cell(cell, said, words, chat=False):
    """The last cell of a decision row with the user's own words, verbatim, in it."""
    if all(spoken(one_line(answer)) in spoken(cell) for _, answer in said):
        return cell
    form = 'quote' if len(said) == 1 else 'quote_of'
    quotes = words['comma'].join(words[form].format(id=q, answer=one_line(answer)) for q, answer in said)
    end = leading_quote(cell)
    if end and any(squash(cell[1:end - 1]) in squash(one_line(answer)) for _, answer in said):
        cell = cell[end:].strip()  # a shortened quotation
    source = words['chat'] if chat else ''
    if re.match(r'^(?:[A-Z]{0,8}GQA\d*\s*)?\d{4}-\d\d-\d\d', cell):
        return quotes + source + cell
    return quotes + source + datetime.date.today().isoformat() + (words['comma'] + cell if cell else '')


def decided_ids(model, p, config):
    """{area: ids} of the questions that a decision row names, here or in the rulings file."""
    found = {}
    for _, area, cells, _ in model.decisions():
        found.setdefault(area, set()).update(ids_in(cells[0]))
    for area, cell, _, _, _ in ruled_rows(p, config):
        found.setdefault(area or None, set()).update(ids_in(cell))
    return found


def absorb(lines, base, p, config, chat=(), removed=None):
    """Carry the user's answers over: quote them in the decision rows, and take each
    answered question out once a decision or an open follow-up stands for it.
    removed collects the text of the questions that go."""
    model, old = Model(lines), Model(base)
    if not (model.complete and old.complete):
        return lines
    words = TEXTS[config['language']]
    answers = {(b.area, b.id): b for b in old.blocks if b.id and b.answer}
    out, drop, notes = list(lines), set(), {}
    before = {(area, tuple(cells)) for _, area, cells, _ in old.decisions()}
    for i, area, cells, column in model.decisions():
        if (area, tuple(cells)) in before and not any((area, q) in chat for q in ids_in(cells[0])):
            continue  # the user has read this row as it stands
        said = [(q, answers[area, q].answer) for q in ids_in(cells[0]) if (area, q) in answers]
        if said and column is not None:
            cells = cells[:column] + [ruling_cell(
                cells[column], said, words, all((area, q) in chat for q, _ in said))] + cells[column + 1:]
            out[i] = mc.join_row('', cells)
    decided = decided_ids(model, p, config)
    for b in model.blocks:
        was = answers.get((b.area, b.id)) if b.id else None
        answer = was.answer if was else b.answer
        if not b.id or not answer:
            continue
        known = decided.get(b.area, set())
        if not b.answer and b.title != was.title:
            continue  # a new question under a used number: a finding
        follow = open_follow_ups(model, b.area, b.id)
        if b.id not in known and not follow and not any(follows(q, b.id) for q in known):
            continue
        drop.update(range(b.head, b.end))
        if removed is not None:
            removed += lines[b.head:b.end] + ['']
        if follow and b.id not in known:
            place = follow[0]
            if squash(one_line(answer)) not in squash('\n'.join(lines[place.head:place.end])):
                notes.setdefault(place.head, []).append(words['earlier'].format(id=b.id, answer=one_line(answer)))
    kept = []
    for i, line in enumerate(out):
        if i not in drop:
            kept.append(line)
            for text in notes.get(i, []):
                kept += ['', text]
    model = Model(kept)
    for b in model.blocks:  # a follow-up without its first question is a question like the others
        if b.id and family(b.id)[1] and b.level > 4 and not any(
                o.area == b.area and o.id and o is not b and follows(b.id, o.id) for o in model.blocks):
            kept[b.head] = kept[b.head][b.level - 4:]
    return kept


def keep_areas(lines, base):
    """Put back an area heading that left the questions while its decisions stay."""
    model, old = Model(lines), Model(base)
    if not (model.complete and old.complete):
        return lines
    start, stop = model.heads['decisions'], model.heads['questions']
    order = [area_key(HEADING.match(lines[i]).group(2)) for i in range(start, stop)
             if model.kinds[i] == 'text' and lines[i].startswith('### ')]
    out = list(lines)
    for i, area in old.areas:
        if area not in order or not AREA_ID.match(STATE.sub('', HEADING.match(base[i]).group(2))):
            continue
        now = Model(out)
        have = {key: at for at, key in now.areas}
        if area in have:
            continue
        later = [have[key] for key in order[order.index(area) + 1:] if key in have]
        at = min(later) if later else now.heads['free']
        out[at:at] = [AREA_COUNT.sub('', base[i]), '']
    return out


def ruled_rows(p, config):
    """(area, first cell, decision) of each row that this sheet wrote to the rulings file."""
    path = resolve(p, config.get('rulings'))
    data = read_bytes(path) if path and config.get('keep') == 'separate' else None
    if not data:
        return []
    rows, inside = [], False
    section = TEXTS[config['language']]['rulings_section'].format(id=config['id'])
    for line in to_lines(data):
        if line.startswith('## '):
            inside = line.strip() == section
        elif inside and mc.is_table_row(line):
            cells = mc.split_row(line)[1]
            if len(cells) >= 6 and not mc.is_separator(cells):
                rows.append((cells[1], cells[2], cells[3], cells[4], cells[5]))
    return rows[1:]


def answer_findings(model, old, p, config, decided, sure, chat=()):
    """What is still missing for each question that the user answered, or left open, in old."""
    bad = []
    present = {(b.area, b.id) for b in model.blocks}
    numbers = [b.id for b in model.blocks + old.blocks if b.id]
    ruled = {(row[0] or None, q) for row in ruled_rows(p, config) for q in ids_in(row[1])}
    here = {(area, q) for _, area, cells, _ in model.decisions() for q in ids_in(cells[0])}
    read = {(area, q) for _, area, cells, _ in old.decisions() for q in ids_in(cells[0])}
    for block in old.blocks:
        if not block.id or block.field is None:
            continue
        known = decided.get(block.area, set())
        by_chat = (block.area, block.id) in chat
        row = (block.area, block.id) in here if by_chat else block.id in known
        follow = bool(open_follow_ups(model, block.area, block.id))
        if any(follows(q, block.id) for q in known) or block.id in sure and (row or follow or not block.answer):
            continue
        if not block.answer:
            if not row and not follow and (block.area, block.id) not in present:
                bad.append((block.area, '%s: the user has not answered it, and your draft lost it: put it back (or, when '
                                        'it is of no use any more: finish --sure %s)' % (block.name, block.id)))
            continue
        kind, option = reading(block.answer, option_names(old, block))
        what = '%s: the user answered%s "%s". It ' % (block.name, ' in the chat' if by_chat else '', one_line(block.answer)[:60])
        advise = advice(kind, option, next_number(block.id, numbers + sorted(known)), label(block.id, config))
        if not row and not follow:
            wrong = sorted(q for q in {q for area, q in here - read if area == block.area}
                           if family(q)[0] == family(block.id)[0] and q not in numbers)
            if wrong:
                advise = 'has the wrong number in your decision row (%s -> %s): write "%s:"' % (
                    label(wrong[0], config), label(block.id, config), label(block.id, config))
            bad.append((block.area, what + advise))
        elif row and not follow and kind in ('question', 'missing'):
            bad.append((block.area, what + advise + ' (or, if your decision row is right: finish --sure %s)' % block.id))
        elif row and not follow and kind == 'unclear' and (block.area, block.id) not in ruled and not any(
                READING.search(' '.join(cells[1:])) for _, area, cells, _ in model.decisions()
                if area == block.area and block.id in ids_in(cells[0])):
            bad.append((block.area, what + advise))
        elif follow and not row and kind in ('choice', 'words', 'accept', 'own'):
            bad.append((block.area, what + advise + '. The new question may stay (or, if this answer decides nothing, as when '
                                                    'their words clash with the choice: finish --sure %s)' % block.id))
    return bad


def examine(lines, base, p, config, history=True, sure=(), chat=()):
    """(area or None, text) lists of findings and warnings for a sheet without marks.

    With history, compare with base, the user's last save: no answer may get lost.
    sure names the questions whose handling the session has confirmed."""
    bad, warn = [], []
    model = Model(lines)
    words = TEXTS[config['language']]
    if not any(l.startswith('# ') for l in lines[:3]):
        bad.append((None, 'the sheet needs a title: "# ..." at its top'))
    for name, _ in PART_NAMES:
        if name not in model.heads:
            bad.append((None, 'the part "%s" is missing; keep its heading, also when nothing stands below' % words[name]))
    if not model.complete:
        if len(model.heads) == 3:
            bad.append((None, 'the parts must stand in this order: decisions, questions, free notes'))
        return bad, warn
    for i, line in enumerate(lines):
        if '{{' in line and model.kinds[i] == 'text':
            bad.append((None, 'a placeholder is left: %s' % line.strip()[:60]))
    old = Model(base) if base else None
    answered = {(b.area, b.id) for b in old.blocks if b.id and b.answer} if history and old and old.complete else set()
    decided = decided_ids(model, p, config)
    for i, area, cells, column in model.decisions():
        if len(cells) >= 3 and column is not None and not cells[column].strip():
            bad.append((area, '%s: the last cell needs the user\'s own words and the date (finish knows only the answers in the sheet)' % cells[0][:40]))
        if config.get('keep') == 'separate' and config.get('to') == 'spec' and cells[0].strip() \
                and not re.search(r'spec|\u4ed5\u69d8', cells[-1], re.I):
            bad.append((area, '%s: write this decision into the specification, then add "spec <section>" '
                              'to its last cell' % cells[0][:40]))
    start, stop = model.heads['decisions'], model.heads['questions']
    for i in range(start, stop):
        m = HEADING.match(lines[i]) if model.kinds[i] == 'text' else None
        if m and i != start and (m.group(2).startswith(ASK) or QUESTION.match(STATE.sub('', m.group(2)))):
            bad.append((None, 'a question stands in the decisions part: %s' % m.group(2)[:40]))
    bad += list_findings(model)
    names = [area for _, area in model.areas]
    for area in sorted({a for a in names if names.count(a) > 1}):
        bad.append((area, 'the area [%s] appears twice in the questions part' % area))
    plain = [area for i, area in model.areas if not AREA_ID.match(STATE.sub('', HEADING.match(lines[i]).group(2)))]
    if plain:
        warn.append((None, '%d area headings have no short id (### [id] name): %s' % (len(plain), ', '.join(plain)[:80])))
    seen = set()
    for block in model.blocks:
        key = (block.area, block.id)
        known = decided.get(block.area, set()) if block.id else set()
        if block.id and key in seen:
            bad.append((block.area, '%s: this question number appears twice' % block.name))
        seen.add(key)
        if not block.answer and block.id in known:
            bad.append((block.area, '%s: already decided; delete the question, or use a new number' % block.name))
        if key in answered:
            continue  # answer_findings tells what to do
        if block.field is None:
            if block.id and block.mark != DONE:
                bad.append((block.area, '%s: the question has no answer field ("%s")' % (block.name, words['answer'])))
            elif block.id and not has_follow_up(model, block):
                bad.append((block.area, '%s: settled; move it to the decisions and delete it here' % block.name))
            continue
        if not block.answer:
            b, w = options_findings(model, block)
            bad += [(block.area, '%s: %s' % (block.name, t)) for t in b]
            warn += [(block.area, '%s: %s' % (block.name, t)) for t in w]
        elif block.id or not has_follow_up(model, block):
            bad.append((block.area, '%s: answered "%s"; an answered question leaves this part: add a decision row, '
                        'or ask again under a new number' % (block.name, one_line(block.answer)[:30])))
    if history and old and old.complete:
        bad += answer_findings(model, old, p, config, decided, sure, chat)
    if model.free.answer and (history or not old):
        bad.append(('*free', 'the free notes still hold text: turn each point into a decision, a question or work, '
                             'then empty the field'))
    user = '\n'.join(base or [])
    for i, line in enumerate(lines):
        for m in re.finditer(STAR + r'(.{0,6})', line):
            if not LEGEND.match(line) and STAR + m.group(1) not in user:
                bad.append((None, '%s is the user\'s mark; delete yours: %s' % (STAR, line.strip()[:40])))
    return bad, warn


# ------------------------------------------------------------- commands

def quiet(run, *args):
    """Run a step of another script; print only what is not a plain OK."""
    text = io.StringIO()
    with contextlib.redirect_stdout(text):
        code = run(*args)
    for line in text.getvalue().splitlines():
        if not line.startswith('OK '):
            print(line)
    return code


def back_up(p):
    """Copy the sheet to old/ under the current time."""
    return quiet(backup_sheet.main, ['', p['sheet']])


def report(bad, warn, areas):
    """Print the findings; those of other writers' areas count as warnings."""
    mine = [b for b in bad if not areas or b[0] is None or b[0] in areas]
    for where, text in mine:
        print('FINDING ' + text)
    for where, text in [b for b in bad if b not in mine] + warn:
        print('WARN ' + text)
    return mine


def edited(before, after):
    """The lines that the user changed outside the answer fields."""
    model, fields, found = Model(after), set(), []
    for b in (model.blocks + [model.free]) if model.complete else []:
        if b.field is not None:
            fields.update(range(b.field, b.end))
    fields.update(row[0] for row in model.answer_rows())
    for tag, _, _, j1, j2 in difflib.SequenceMatcher(None, before, after, autojunk=False).get_opcodes():
        for j in range(j1, j2) if tag in ('insert', 'replace') else ():
            line = after[j]
            marked = HEADING.match(line) and (ASK in line or DONE in line)
            if j not in fields and line.strip() and not COUNT_LINE.match(line) and not marked:
                found.append(line.strip()[:200])
    return found


def places(draft, areas=None):
    """Print where the rows and the new questions of these areas go in the draft."""
    model = Model(draft)
    if not model.complete:
        return
    parts = {'decisions': model.heads['questions'], 'questions': model.heads['free']}
    spots = {}
    for part, stop in parts.items():
        heads = [(i, area_key(HEADING.match(draft[i]).group(2))) for i in range(model.heads[part] + 1, stop)
                 if model.kinds[i] == 'text' and draft[i].startswith('### ')]
        heads = [(i, area) for i, area in heads if part == 'decisions' or (i, area) in model.areas]
        for (i, area), (end, _) in zip(heads or [(model.heads[part], None)], heads[1:] + [(stop, None)]):
            rows = [row[0] for row in model.decisions() if i < row[0] < end]
            if part == 'decisions' and rows:
                end = rows[-1] + 1
            while end > i + 1 and (not draft[end - 1].strip() or is_rule(draft[end - 1])):
                end -= 1
            spots.setdefault(area, {})[part] = str(end)
    print('PLACES  lines of the draft after which new text goes (work from the bottom up, then they stay right)')
    for area, spot in spots.items():
        if areas is None or area in areas:
            print('        %sdecision row: %s, question: %s' % (
                '[%s] ' % area if area else '', spot.get('decisions', '-'), spot.get('questions', '-')))


def digest(live, before, config, draft=None):
    """Print what the user wrote since the version in before, each answer with its question."""
    at = {(b.area, b.id or b.title): b for b in Model(draft or live).blocks}
    touched = set()
    new, old = Model(live), Model(before or [])
    known = {(b.area, b.id or b.title): b.answer for b in old.blocks} if old.complete else {}
    found = 0
    for b in new.blocks if new.complete else []:
        if b.answer and b.answer != known.get((b.area, b.id or b.title), ''):
            here = at.get((b.area, b.id or b.title))
            print('ANSWER  %s   (%s)' % (b.name, 'draft lines %d-%d' % (here.head + 1, here.end) if here else 'not in the draft'))
            for line in live[b.head:b.field]:
                if line.strip():
                    print('      | ' + line)
            print('     => ' + b.answer.replace('\n', '\n        '))
            touched.add(b.area)
            if b.id:
                numbers = [x.id for x in new.blocks]
                print('     -> ' + advice(*reading(b.answer, option_names(new, b)), next_number(b.id, numbers),
                                         label(b.id, config)))
            found += 1
    for i, cells, answer, _, _ in new.answer_rows():
        if answer:
            print('ANSWER  %s: %s' % (cells[0][:40], answer))
    waiting = [b.name for b in new.blocks if b.field is not None and not b.answer] if new.complete else []
    if new.complete and new.free.answer and (not old.complete or new.free.answer != old.free.answer):
        print('FREE NOTES')
        print('        ' + new.free.answer.replace('\n', '\n        '))
        print('     -> a wish or an order is not decided yet: ask how to do it in a new question (scene, options); when nothing '
              'is left to choose, a decision row; then empty the field')
        found += 1
    if before:
        for line in edited(before, live):
            print('EDITED  %s' % line)
            found += 1
    if waiting:
        print('STILL OPEN  ' + ' / '.join(waiting))
    places(draft or live, touched or None)
    return found


def outdate(p, before, live):
    """An answer of the chat is the older one when the sheet got another answer in a later save."""
    notes = load_chat(p)
    if not notes:
        return
    saved = os.path.getmtime(p['sheet'])
    old, new = [{(b.area, b.id): b.answer for b in Model(bare(to_lines(x or b''))).blocks} for x in (before, live)]
    for note in notes:
        key = (note['area'], note['number'])
        if saved > note['at'] and new.get(key) and new.get(key) != old.get(key):
            note['older'] = True
    save_chat(p, notes)


def chat_digest(p, lines, config, draft):
    """Print the answers that the user gave in the chat, and where they differ from the sheet."""
    notes = load_chat(p)
    if not notes:
        return
    clashes = {c[0]: c for c in with_chat(lines, draft, p)[2]}
    model = Model(lines)
    numbers = [b.id for b in model.blocks if b.id]
    for note in notes:
        block = next((b for b in model.blocks if b.area == note['area'] and b.id == note['number']), None)
        names = option_names(model, block) if block and block.field is not None else []
        print('CHAT ANSWER  %squestion %s  => %s' % ('[%s] ' % note['area'] if note['area'] else '', note['number'], one_line(note['answer'])))
        clash = clashes.get(note['number'])
        if clash:
            print('     the sheet says "%s"; the newer answer counts: "%s". finish tells the user in one line'
                  % (one_line(clash[2]), one_line(clash[1] if clash[3] else clash[2])))
        if not clash or clash[3]:
            print('     -> ' + advice(*reading(note['answer'], names), next_number(note['number'], numbers + [note['number']]),
                                     label(note['number'], config)))


def digest_since(p, live, config, draft):
    """Print what the user wrote since the sheet was last written, and the places in the draft."""
    chat_digest(p, set_state(structure(bare(to_lines(live)), config), config), config, draft)
    written = read_bytes(p['written'])
    if live == written:
        places(draft)
        return
    now, before = [set_state(structure(bare(to_lines(x)), config), config) if x else None for x in (live, written)]
    digest(now, before, config, draft)


def cmd_start(args):
    p = paths_of(args.sheet)
    live = read_bytes(p['sheet'])
    if live is None:
        print('ERROR no such sheet: %s (a new sheet starts with init)' % p['sheet'])
        return 2
    lines = to_lines(live)
    config = load_config(p)
    if config is None:
        config = guess_config(p, lines)
        save_config(p, config)
        print('NOTE wrote the settings %s (id %s)' % (os.path.basename(p['config']), config['id']))
    if not config.get('asked'):
        print('NOTE ask the user where decisions go (SKILL.md, "The first round"), then run: config <sheet> --keep ...')
    for name in find_copies(p, config):
        print('COPY    the user may have answered in this copy; take its answers over first: merge "%s" "%s"'
              % (args.sheet, name))
    os.makedirs(p['old'], exist_ok=True)
    if read_bytes(p['draft']) is not None and not args.fresh:
        print('NOTE a draft of an unfinished round exists, and it stays: %s' % p['draft'])
        print('     Go on with it, or run start --fresh to drop it.')
        digest_since(p, live, config, to_lines(read_bytes(p['draft'])))
        return 0
    written = read_bytes(p['written'])
    model = Model(bare(lines))
    if live == written and not (args.owner_said or args.not_sent) and model.complete and model.open_questions():
        print('WAIT the user has this version and has not saved it since. They may be writing answers right now, and a '
              'new version would collide with them. No draft was made; do not touch the sheet.')
        print('     Something urgent, or a question that the user just added? Ask it in the chat NOW, in full (scene, options '
              'a and b, your recommendation). Do not wait for the next round. Note the reply: said "%s" <number> "<their words>"'
              % args.sheet)
        print('     The user said that they are done, or answered in the chat: start "%s" --owner-said "<their words>"' % args.sheet)
        print('     You have not sent this version to the user yet: start "%s" --not-sent' % args.sheet)
        return 5
    back_up(p)
    if live != written:
        shutil.copyfile(p['sheet'], p['saved'])
        print('SAVED   the user saved the sheet; the answers follow. Go on only if they also said that they are done')
    else:
        print('NOTE the user has not saved since the sheet was last written')
    now = set_state(structure(bare(lines), config), config)
    if live != written:
        outdate(p, written, live)
    digest_since(p, live, config, now)
    shutil.copyfile(p['sheet'], p['started'])
    write_lines(p['draft'], now)
    print('DRAFT   %s' % p['draft'])
    print('Do not read the whole sheet or draft: everything new stands above. Read only the lines that you edit, '
          'then run: finish %s' % args.sheet)
    return 0


def digest_of(path):
    return hashlib.sha256(read_bytes(path)).hexdigest()[:16]


def title_of(lines):
    return next((l.strip() for l in lines[:12] if l.startswith('# ')), None)


def find_copies(p, config):
    """Copies of the sheet that the user saved under another name in the same folder, the newest first."""
    title, found = title_of(bare(to_lines(read_bytes(p['sheet'])))), []
    for name in os.listdir(p['folder']):
        path = os.path.join(p['folder'], name)
        if not name.lower().endswith('.md') or path == p['sheet'] or not os.path.isfile(path):
            continue
        if p['stem'].lower() not in name.lower() or os.path.exists(path[:-3] + '.gqa.json'):
            continue
        lines = bare(to_lines(read_bytes(path)))
        if title_of(lines) == title and Model(lines).complete and digest_of(path) not in config.get('merged', []):
            found.append(path)
    return sorted(found, key=os.path.getmtime, reverse=True)


def closest(p, copy):
    """The kept version of the sheet with the fewest differing lines: the one that the copy began as."""
    lines, best = collections.Counter(bare(copy)), None
    for name in os.listdir(p['old']) if os.path.isdir(p['old']) else []:
        path = os.path.join(p['old'], name)
        if re.match(re.escape(p['stem']) + r'(?:_\d|\.(?:last-written|owner-saved|started)\.md$)', name):
            other = collections.Counter(bare(to_lines(read_bytes(path))))
            size = sum(((lines - other) + (other - lines)).values())
            best = min(best or (size, path), (size, path))
    return best[1] if best else None


def cmd_merge(args):
    p = paths_of(args.sheet)
    if read_bytes(p['sheet']) is None:
        print('ERROR no such sheet: %s' % p['sheet'])
        return 2
    config = load_config(p) or guess_config(p, to_lines(read_bytes(p['sheet'])))
    copies = [os.path.abspath(args.copy)] if args.copy else find_copies(p, config)
    if len(copies) != 1 or read_bytes(copies[0]) is None:
        print('ERROR name the copy: merge "%s" <copy>. %s' % (
            args.sheet, 'Found: ' + ' , '.join(copies) if len(copies) > 1 else 'No copy of this sheet lies beside it.'))
        return 2
    code = quiet(lock_sheet.acquire, p['sheet'], args.actor, args.wait, 2, 10)
    if code:
        return code
    try:
        return merge_locked(p, config, copies[0], args.sheet)
    finally:
        quiet(lock_sheet.release, p['sheet'], args.actor)


def merge_locked(p, config, path, name):
    """Write the answers of the copy into the sheet, as if the user had saved them there."""
    live, copy = read_bytes(p['sheet']), to_lines(read_bytes(path))
    start = closest(p, copy)
    base = to_lines(read_bytes(start)) if start else []
    raw = to_lines(live)
    plain, origin = bare_map(raw)
    model, theirs = Model(plain), structure(bare(copy), config)
    if not model.complete or not Model(theirs).complete:
        print('ERROR the sheet or the copy does not have the three parts: decisions, questions, free notes')
        return 2
    places, twice = answer_places(model)
    old, new = answers_of(structure(bare(base), config)), answers_of(theirs)
    seen, asked = chunks(neutral(copy, config)), chunks(neutral(raw, config))
    rulings = {}
    for _, area, cells, _ in model.decisions():
        rulings.setdefault(area, []).append(squash(' '.join(cells)))
    changes, lost, same = [], [], 0
    for key, answer in new.items():
        now = places[key][0] if key in places else None
        if not answer or now == answer:
            same += bool(answer)
        elif key == ('free',):
            if old.get(key) and answer.startswith(old[key]) and not now:
                answer = answer[len(old[key]):].strip()  # an earlier round has read the notes that it began with
                same += 1
            if answer and squash(answer) not in squash(now or ''):
                changes.append((key, (now + '\n' if now else '') + answer))
        elif key not in places and (old.get(key) == answer or any(
                key[2] in row and squash(one_line(answer)) in row for row in rulings.get(key[1], []))):
            same += 1  # an earlier round has handled it
        elif key in twice:
            lost.append((key, answer, 'this question number appears twice in the sheet'))
        elif key not in places:
            lost.append((key, answer, 'the sheet no longer has this question'))
        elif key[0] == 'q' and seen.get(key) != asked.get(key):
            lost.append((key, answer, 'the sheet asks this question in other words now'))
        elif now and now != old.get(key):
            lost.append((key, answer, 'the sheet holds another answer: "%s"' % one_line(now)))
        else:
            changes.append((key, answer))
    count = len(changes)
    if lost:  # they wait in the free notes, with their question, until a session has handled them
        words = TEXTS[config['language']]
        text = '\n'.join(words['lost'].format(id=key[2], answer=one_line(answer)) for key, answer, _ in lost)
        free = dict(changes).get(('free',), model.free.answer)
        changes = [c for c in changes if c[0] != ('free',)] + [(('free',), (free + '\n' if free else '') + text)]
    edits = []
    for key, answer in changes:
        place = places[key][1]
        if key[0] == 'r':
            at = origin[place[0]]
            indent, cells = mc.split_row(raw[at])
            cells += [''] * (place[4] + 1 - len(cells))
            edits.append((at, at + 1, [mc.join_row(indent, cells[:place[4]] + [answer] + cells[place[4] + 1:])]))
        else:
            first, last = origin[place.field], origin[max(place.field, place.end - 1)] + 1
            edits.append((first, last, field_lines(plain[place.field], answer)))
    back_up(p)
    for first, last, text in sorted(edits, reverse=True, key=lambda e: e[0]):
        raw[first:last] = text
    if edits:
        write_lines(p['sheet'], raw, live)
        os.utime(p['sheet'], (os.path.getmtime(path),) * 2)  # the user wrote these answers then, not now
    config['merged'] = config.get('merged', []) + [digest_of(path)]
    save_config(p, config)
    print('MERGED  %d answers from %s (it began as %s); %d were here already'
          % (count, path, os.path.basename(start) if start else 'an unknown version', same))
    for key, answer in changes:
        print('        %s: %s' % (key_name(key), one_line(answer)[:80]))
    for key, answer, why in lost:
        print('UNPLACED %s: "%s"' % (key_name(key), one_line(answer)))
        print('         %s. It waits in the free notes; handle it from there.' % why)
    for line in edited(structure(bare(base), config), theirs) if base else []:
        print('EDITED  only in the copy, not taken over: %s' % line)
    print('Now run: start "%s"%s' % (name, '' if edits else ' --owner-said "<their words>"'))
    return 0


def row_head(config):
    return mc.split_row(TEXTS[config['language']]['decision_head'][0])[1]


def settle(lines, base, p, config, undated=None):
    """Move decisions out of the sheet once the user has seen them there.

    Returns the lines of the sheet and the rows to add to the rulings file."""
    model = Model(lines)
    known = {(a or '', q, d) for a, q, d, _, _ in ruled_rows(p, config)}
    old = Model(base) if base else None
    seen = {(a or '', tuple(cells)) for _, a, cells, _ in old.decisions()} if old and old.complete else set()
    rows, drop = [], set()
    keep_rows = config.get('to') in ('rulings', 'rulings-then-spec')
    for i, area, cells, _ in model.decisions(row_head(config)):
        area = area or ''
        text = ' / '.join(cells[1:-1]) if len(cells) > 2 else ' / '.join(cells[1:])
        if keep_rows and (area, cells[0], text) not in known:
            rows.append((area, cells[0], text, cells[-1] if len(cells) > 2 else '', undated))
        if (area, tuple(cells)) in seen:
            drop.add(i)
    if not drop:
        return lines, rows
    for first, table in model.tables(model.heads['decisions'], model.heads['questions']):
        body = [i for i, _ in table[1:]]
        if body and all(i in drop for i in body):
            drop.update(range(first, body[-1] + 1))
    out = []
    for i, line in enumerate(lines):
        if i not in drop and not (not line.strip() and out and not out[-1].strip()):
            out.append(line)
    place = config.get('spec') if config.get('to') == 'spec' else config.get('rulings')
    moved = TEXTS[config['language']]['moved'].format(path=place)
    if moved not in out:
        at = Model(out).heads['decisions'] + 1
        out = out[:at] + ['', moved] + out[at:]
    return out, rows


def split_rest(lines, base, pointer, head_is):
    """Take everything but decision rows out of the decisions part, where the user has seen all of it.

    Returns the lines of the sheet, the text to keep elsewhere, and the areas that stay for another round."""
    model = Model(lines)
    seen = set(base or [])
    start, stop = model.heads['decisions'], model.heads['questions']
    heads = [i for i in range(start + 1, stop) if model.kinds[i] == 'text' and lines[i].startswith('### ')]
    rows = {i for i, _, _, _ in model.decisions(head_is)}
    held = set(rows)
    for first, table in model.tables(start, stop):  # the head of a table that still holds a new decision
        if any(i in rows for i, _ in table[1:]):
            held |= {first, first + 1}
    drop, moved, stay = set(), [], []
    for head, end in zip([start] + heads, heads + [stop]):
        rest = [i for i in range(head + 1, end) if i not in held and lines[i] != pointer]
        text = [lines[i] for i in rest if not is_rule(lines[i]) or model.kinds[i] != 'text']
        if not any(l.strip() for l in text):
            continue
        if all(l in seen for l in text if l.strip()):
            drop.update(rest)
            while text and not text[0].strip():
                text.pop(0)
            moved += ([lines[head], ''] if head != start else []) + trim_end(text) + ['']
        else:
            stay.append(area_key(HEADING.match(lines[head]).group(2)))
    out = []
    for i, line in enumerate(lines):
        if i not in drop:
            if i in heads and out and out[-1].strip():
                out.append('')
            out.append(line)
    return out, moved, stay


def lost_lines(before, after):
    """The lines of before that stand nowhere in after; a table row may stand there in other columns."""
    where, found = [squash(line) for line in after], []
    for line in before:
        cells = mc.split_row(line)[1] if mc.is_table_row(line) else [line]
        if not line.strip() or mc.is_separator(cells):
            continue
        order = re.compile('.*?'.join(re.escape(squash(c)) for c in cells))
        if not any(order.search(other) for other in where):
            found.append(line)
    return found


def add_old_text(p, config, text):
    """Append text of an old sheet, as it stands, to a section of its own in the rulings file."""
    path, words = resolve(p, config['rulings']), TEXTS[config['language']]
    data = read_bytes(path)
    lines = trim_end(to_lines(data)) if data else [words['rulings_title']]
    write_lines(path, lines + ['', words['rulings_old'].format(id=config['id']), ''] + text, data)
    return path


def add_rulings(p, config, rows):
    """Append rows to the sheet's own table in the rulings file."""
    words = TEXTS[config['language']]
    path = resolve(p, config['rulings'])
    data = read_bytes(path)
    lines = trim_end(to_lines(data)) if data else [words['rulings_title']]
    section = words['rulings_section'].format(id=config['id'])
    if section not in lines:
        lines += ['', section, ''] + words['rulings_head']
    at = lines.index(section) + 1
    while at < len(lines) and not lines[at].startswith('## '):
        at += 1
    while not lines[at - 1].strip():
        at -= 1
    today = datetime.date.today().isoformat()
    later = 'TODO' if config.get('to') == 'rulings-then-spec' else '-'
    dated = [(re.search(r'\d{4}-\d\d-\d\d', row[3]), row) for row in rows]  # the day of the ruling, if it is given
    new = [mc.join_row('', [m.group(0) if m else row[4] or today, *row[:4], later]) for m, row in dated]
    write_lines(path, lines[:at] + new + lines[at:], data)
    return path


def cmd_finish(args):
    p = paths_of(args.sheet)
    config = load_config(p)
    if config is None or read_bytes(p['draft']) is None:
        print('ERROR no draft. Run start (or init for a new sheet), edit the draft, then finish.')
        return 2
    code = quiet(lock_sheet.acquire, p['sheet'], args.actor, args.wait, 2, 10)
    if code:
        return code
    try:
        return finish_locked(args, p, config)
    finally:
        quiet(lock_sheet.release, p['sheet'], args.actor)


def finish_locked(args, p, config):
    live, started = read_bytes(p['sheet']), read_bytes(p['started'])
    draft = to_lines(read_bytes(p['draft']))
    if live != started and live is not None:
        by_user = live != read_bytes(p['written'])
        merged, conflicts, lost = merge_meanwhile(to_lines(started) if started else [], draft, to_lines(live), config)
        merged = set_state(merged, config)
        back_up(p)
        shutil.copyfile(p['sheet'], p['started'])
        write_lines(p['draft'], merged)
        draft = merged
        if by_user:
            outdate(p, started, live)
            shutil.copyfile(p['sheet'], p['saved'])
            print('SAVED-MEANWHILE the user saved after your start; the draft now holds both versions')
            digest(set_state(structure(bare(to_lines(live)), config), config),
                   set_state(structure(bare(to_lines(started)), config), config) if started else None, config, draft)
        for ours, theirs in conflicts:
            print('CONFLICT the draft keeps yours: %s' % ' / '.join(l for l in ours if l.strip())[:200])
            print('         the sheet has:         %s' % ' / '.join(l for l in theirs if l.strip())[:200])
        for key, answer, why in lost:
            print('UNPLACED %s: "%s"' % (key_name(key), one_line(answer)))
            print('         %s. The answer stands in no field of the draft: compare it with what you wrote there.' % why)
        if by_user or conflicts or lost:
            print('Read this, edit the draft %s, then run finish again.' % p['draft'])
            return 4
    if load_chat(p) and not os.path.exists(p['saved']) and live is not None:
        shutil.copyfile(p['sheet'], p['saved'])  # the user answered this version, although only in the chat
    saved = read_bytes(p['saved'])
    base = structure(bare(to_lines(saved)), config) if saved else None
    new = structure(bare(draft), config)
    chat, clashes, removed = set(), [], []
    if base:
        was, chat, clashes = with_chat(base, new, p)
        was = set_state(was, config)  # base itself keeps the marks and counts that the user saw
        new = structure(keep_areas(absorb(new, was, p, config, chat, removed), was), config)
    new = set_state(new, config)
    sure = [q for text in args.sure or [] for q in re.split(r'[,\s]+', text) if q]
    bad, warn = examine(new, was if base else None, p, config, sure=sure, chat=chat)
    model = Model(new)
    urgent = [b for b in model.blocks if b.id in (args.urgent or []) and b.field is not None and not b.answer]
    if len(urgent) != len(args.urgent or []):
        bad.append((None, '--urgent names a question that is not open: %s' % ', '.join(args.urgent)))
    if report(bad, warn, args.area):
        print('NG the sheet stays as it was. Fix the draft, then run finish again: %s' % p['draft'])
        return 1
    rows = []
    old_text = []
    if config.get('keep') == 'separate':
        whole = new
        new, rows = settle(new, base, p, config, '-' if args.split else None)
        if args.split:
            whole += removed
            new, old_text, stay = split_rest(new, base, TEXTS[config['language']]['moved'].format(path=config['rulings']), row_head(config))
            old_text += removed
            lost = lost_lines(whole, new + old_text + [mc.join_row('', row[:4]) for row in rows]
                              + to_lines(read_bytes(resolve(p, config['rulings'])) or b''))
            if lost:
                print('NG the split would lose %d lines, so nothing was written: %s' % (len(lost), ' // '.join(lost)[:500]))
                return 1
            print('SPLIT   %d decision rows and %d other lines go to the rulings file; every line is there or in the sheet'
                  % (len(rows), sum(1 for l in old_text if l.strip())))
            if stay:
                print('        The user has not seen these areas as they stand; split them in the next round: %s' % ', '.join(stay))
        new = set_state(new, config)
    elif args.split:
        print('ERROR --split needs another file for the decisions: config "%s" --keep separate --to rulings' % args.sheet)
        return 2
    counts, notes = {'lines': 0}, {}
    out = new
    if base:
        out, notes, counts, _ = mc.remark(base, new)
        out = mc.add_notes(out, ['\n'] * len(out), notes)[0]
    tag = config['id']
    if rows:
        path = add_rulings(p, config, rows)
        print('RULINGS %d rows added: %s' % (len(rows), path))
    if old_text:
        add_old_text(p, config, old_text)
    write_lines(p['sheet'], [tag, ''] + out, live)
    shutil.copyfile(p['sheet'], p['written'])
    back_up(p)
    for name in ('draft', 'started', 'chat'):
        if os.path.exists(p[name]):
            os.remove(p[name])
    model = Model(new)
    free = 0 if model.free.answer else 1
    questions = model.open_questions()
    print('OK wrote %s: %d open questions, %d changed lines marked, 0 findings' % (p['sheet'], questions, counts['lines']))
    size = os.path.getsize(p['sheet'])
    if config.get('keep') == 'gqa' and size > 40000:
        print('WARN the sheet has %d kB; offer the user to keep the decisions in rulings.md '
              '(config --keep separate --to rulings --rulings rulings.md)' % (size // 1000))
    print('From now on the user may be writing: leave the sheet alone until they say that they are done.')
    print('Found a slip before you sent the message? start "%s" --not-sent' % args.sheet)
    if grsmd_page() and not saved:
        print('SHOW    the user has never opened this sheet: run open "%s", then send the message' % args.sheet)
    print('=== Your chat message: paste these lines as they stand, then add in a few lines what you decided and asked ===')
    for line in message(p, config, tag, questions, free, urgent, clashes):
        print(line)
    return 0


def shown(path):
    """A path as the user reads it: relative to the current folder when it lies inside."""
    rel = os.path.relpath(path)
    return path if rel.startswith('..') else './' + rel.replace(os.sep, '/')


def path_sentence(p, config):
    words = TEXTS[config['language']]
    tag, sheet = config['id'], shown(p['sheet'])
    rulings, spec = resolve(p, config.get('rulings')), resolve(p, config.get('spec'))
    key = 'tell_paths'
    if config.get('keep') == 'separate':
        key = {'rulings': 'tell_paths_rulings', 'spec': 'tell_paths_spec',
               'rulings-then-spec': 'tell_paths_both'}.get(config.get('to'), key)
    return words[key].format(tag=tag, sheet=sheet, rulings=shown(rulings) if rulings else '',
                             spec=shown(spec) if spec else '')


def message(p, config, tag, questions, free, urgent, clashes):
    """The lines for the user: the full path, what is left, what is urgent; sometimes a clash and the folders."""
    words = TEXTS[config['language']]
    lines = [words['tell_file'].format(tag=tag, path=p['sheet'])]
    lines.append(words['tell_count' if questions else 'tell_zero'].format(
        n=questions + free, q=questions, f=free, tag=tag, done_tag=tag + 'U'))
    lines += [words['tell_urgent'].format(title=b.title) for b in urgent]
    lines += [clash_line(c, config) for c in clashes]
    if not config.get('told_paths'):
        lines.append(path_sentence(p, config))
        if git_state(p['folder']) == 'tracked':
            lines.append(words['tell_git'])
        config['told_paths'] = True
        save_config(p, config)
    return lines


def cmd_check(args):
    p = paths_of(args.sheet)
    live = read_bytes(p['sheet'])
    if live is None:
        print('ERROR no such sheet: %s' % p['sheet'])
        return 2
    lines = to_lines(live)
    config = load_config(p) or guess_config(p, lines)
    tag = config['id']
    is_last_written = live == read_bytes(p['written'])
    first_line = lines[0]
    found_tag = TAG.fullmatch(first_line)
    bad = []
    if is_last_written:
        if first_line != tag:
            bad.append((None, 'line 1 must read %s (now: %s)' % (tag, first_line.strip()[:30] or 'empty')))
    elif first_line.strip() and not first_line.startswith('# '):
        if not found_tag or found_tag.group(1).upper() != tag:
            bad.append((None, 'line 1 must read %s or %s (now: %s)' % (tag, tag + 'U', first_line.strip()[:30])))
    now = bare(lines)
    want = set_state(structure(now, config), config)
    for kind, i1, i2, j1, j2 in difflib.SequenceMatcher(None, now, want, autojunk=False).get_opcodes():
        if kind != 'equal' and any(l.strip() for l in now[i1:i2] + want[j1:j2]):
            bad.append((None, 'finish would change: %s -> %s' % (
                ' / '.join(l for l in now[i1:i2] if l.strip())[:70] or '(nothing)',
                ' / '.join(l for l in want[j1:j2] if l.strip())[:70] or '(nothing)')))
    saved = read_bytes(p['saved'])
    base = structure(bare(to_lines(saved)), config) if saved else None
    more, warn = examine(want, set_state(base, config) if base else None, p, config, history=False)
    if is_last_written:
        out = want
        if base:
            out, notes, _, _ = mc.remark(base, want)
            out = mc.add_notes(out, ['\n'] * len(out), notes)[0]
        if trim_end([tag, ''] + out) != trim_end(lines):
            bad.append((None, 'the change marks differ from the changes since the user\'s save'))
    mine = report(bad + more, warn, args.area)
    print('%s check: %d findings' % ('NG' if mine else 'OK', len(mine)))
    return 1 if mine else 0


def has_completion_tag(line, sheet_id):
    tag = TAG.fullmatch(line)
    return bool(tag and tag.group(1).upper() == sheet_id and tag.group(2))


def reply_status(lines, written, sheet_id):
    if not has_completion_tag(lines[0], sheet_id):
        return 'saved but without U'
    before = to_lines(written) if written is not None else []
    has_old_completion_tag = before and has_completion_tag(before[0], sheet_id)
    if has_old_completion_tag and trim_end(before[1:]) == trim_end(lines[1:]):
        return 'waits for the user'
    return 'the user is done (U)'


def cmd_status(args):
    for sheet in args.sheet:
        p = paths_of(sheet)
        live = read_bytes(p['sheet'])
        if live is None:
            print('MISSING %s' % sheet)
            continue
        lines = to_lines(live)
        config = load_config(p) or guess_config(p, lines)
        model = Model(bare(lines))
        spec = sum(1 for r in ruled_rows(p, config) if r[4] == 'TODO')
        written = read_bytes(p['written'])
        is_saved = live != written
        reply = reply_status(lines, written, config['id']) if is_saved else 'waits for the user'
        print('%s open=%s free=%s saved=%s reply="%s" draft=%s lock=%s%s %s' % (
            config['id'], model.open_questions() if model.complete else '?',
            '?' if not model.complete else 'text' if model.free.answer else 'empty',
            'yes' if is_saved else 'no', reply,
            'yes' if os.path.exists(p['draft']) else 'no',
            'yes' if os.path.exists(p['sheet'] + '.lock') else 'no',
            ' to-spec=%d' % spec if spec else '', p['sheet']))
    return 0


WEB = 'https://goodrelax.github.io/gr-simple-md-renderer/'


def grsmd_page():
    """The GRSMD.html that came with this tool (in the plugin), or None."""
    path = os.path.normpath(os.path.join(HERE, '..', 'GRSMD.html'))
    return path if os.path.isfile(path) else None


def registered_program():
    """Read the executable and page for the current Windows user."""
    try:
        import winreg
    except ImportError:
        return None

    def registry_string(key, name=''):
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, 'Software\\' + key) as entry:
                value, kind = winreg.QueryValueEx(entry, name)
                return value if kind == winreg.REG_SZ and isinstance(value, str) else ''
        except OSError:
            return ''

    command = registry_string(r'Classes\GRSMD.Markdown\shell\open\command')
    direct = re.fullmatch(r'\s*"([^"]+\.exe)"\s+-GrsmdPath\s+"([^"]+)"\s+"%1"\s*', command, re.I)
    if direct and all(os.path.isabs(path) and os.path.isfile(path) for path in direct.groups()):
        return direct.groups()

    # Why: Explorer records the opener after the user chooses it in Open with.
    command = registry_string(r'Classes\Applications\GRSMD.exe\shell\open\command')
    manual = re.fullmatch(r'\s*(?:"([^"]+)"|([^\s"]+))(?:\s+(?:"%[1L]"|%[1L]))?\s*', command, re.I)
    opener = (manual[1] or manual[2]) if manual else ''
    if not (os.path.isabs(opener) and os.path.basename(opener).lower() == 'grsmd.exe' and os.path.isfile(opener)):
        return None
    pair = re.fullmatch(r'([0-9a-f]{64})\|([^|]+)', registry_string('GRSMD', 'OpenWithLaunch'))
    if pair:
        program = os.path.join(os.path.dirname(opener), 'grsmd-' + pair[1] + '.exe')
        if os.path.isfile(program) and os.path.isabs(pair[2]) and os.path.isfile(pair[2]):
            return program, pair[2]
    return None


def tell_opened(sheet, words, is_linked):
    print('OPENED  %s' % sheet)
    guidance = ('Edit the answer, add U to the ID on line 1, then press Save to write back to the sheet.'
                if is_linked else words['opened'])
    print('Say to the user: ' + guidance)
    return 0


def cmd_open(args):
    """Show the sheet with the registered program, the launcher, or the browser."""
    p = paths_of(args.sheet)
    if read_bytes(p['sheet']) is None:
        print('ERROR no such sheet: %s' % p['sheet'])
        return 2
    words = TEXTS[(load_config(p) or {'language': 'en'})['language']]
    if os.name == 'nt':
        registered = registered_program()
        if registered:
            program, installed_page = registered
            report_id = uuid.uuid4().hex
            report = os.path.join(tempfile.gettempdir(), 'grsmd-report-' + report_id + '.txt')
            try:
                problem, is_linked = launch([program, '-GrsmdPath', installed_page, '-Path', p['sheet'],
                                             '-Browser', args.browser, '-ReportId', report_id], report)
                if problem is None:
                    return tell_opened(p['sheet'], words, is_linked)
            except OSError as error:
                print('WARN the registered program could not open the sheet (%s)' % error)
            finally:
                for path in (report, report + '.part'):
                    with contextlib.suppress(OSError):
                        os.remove(path)
    page = grsmd_page()
    launcher = os.path.normpath(os.path.join(HERE, '..', 'launcher', 'Open-Grsmd.ps1'))
    if os.name == 'nt' and page and os.path.isfile(launcher):
        command = ['powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', launcher, p['sheet'],
                   '-GrsmdPath', page, '-Browser', args.browser]
        problem, is_linked = launch(command)
        if problem is None:
            return tell_opened(p['sheet'], words, is_linked)
        print('WARN the launcher did not open it (%s); showing the page and the folder instead' % problem)
    try:
        show_beside(page or WEB, p['sheet'])
    except OSError as e:
        print('ERROR no window can open here (%s). Give the user the two addresses: %s and %s' % (e, page or WEB, p['sheet']))
        return 1
    print('SHOWN   %s and the folder of %s' % (page or WEB, p['sheet']))
    print('Say to the user: ' + words['drop'].format(name=os.path.basename(p['sheet'])))
    return 0


def launch(command, report=None):
    """Return the opening problem, if any, and whether Save is linked to the sheet."""
    for name in os.listdir(tempfile.gettempdir()):
        if name.startswith('gqa-open-'):
            with contextlib.suppress(OSError):  # Why: A launcher can still hold its log.
                os.remove(os.path.join(tempfile.gettempdir(), name))
    handle, log = tempfile.mkstemp(prefix='gqa-open-', suffix='.log')
    try:
        with os.fdopen(handle, 'wb') as out:
            # Why: The launcher can outlive this command.
            run = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=out, stderr=out, close_fds=True,
                                   creationflags=subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP)
    except OSError as e:
        return str(e), False
    for _ in range(120 if report else 80):
        text = (read_bytes(report or log) or b'').decode('utf-8', 'replace')
        if 'Opened in GRSMD: ' in text:
            return None, 'Press [Save] in GRSMD to save over the file.' in text
        if (report and text) or run.poll() is not None:
            return (' '.join(text.split())[:300] or 'exit code %d' % run.returncode), False
        time.sleep(0.25)
    if report and run.poll() is None:
        run.kill()
        run.wait()
    return 'no answer from the launcher', False


def show_beside(page, sheet):
    if os.name == 'nt':
        os.startfile(page)
        subprocess.Popen('explorer.exe /select,"%s"' % sheet)
    elif sys.platform == 'darwin':
        subprocess.run(['open', page], check=False)
        subprocess.run(['open', '-R', sheet], check=False)
    else:
        for target in (page, os.path.dirname(sheet)):
            subprocess.Popen(['xdg-open', target], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                             stderr=subprocess.DEVNULL, start_new_session=True)


def git_state(folder):
    """'tracked' (git would take the folder), 'ignored' or 'none' (no repository, or no git)."""
    while not os.path.isdir(folder):
        folder = os.path.dirname(folder)
    try:
        code = subprocess.run(['git', 'check-ignore', '-q', os.path.join(folder, 'x.md')], cwd=folder,
                              capture_output=True).returncode
    except OSError:
        return 'none'
    return {0: 'ignored', 1: 'tracked'}.get(code, 'none')


SKIP = {'node_modules', '.git', 'old', 'dist', 'build', 'output', 'temp', 'tmp', 'vendor', '__pycache__'}


def find_files(root, pattern, depth=3):
    found = []
    for folder, dirs, files in os.walk(root):
        rel = os.path.relpath(folder, root)
        level = 0 if rel == '.' else rel.count(os.sep) + 1
        dirs[:] = [d for d in dirs if d not in SKIP and not d.startswith('.')] if level < depth else []
        found += [os.path.join(folder, f) for f in files if pattern.search(f)]
    return found


def cmd_suggest(args):
    """Propose the paths, so that the user corrects a proposal instead of facing a blank."""
    root = os.path.abspath(args.root)
    slug = re.sub(r'[^a-z0-9]+', '-', args.topic.lower()).strip('-') or 'questions'
    sheets = find_files(root, re.compile(r'\.gqa\.json$|qa-.*\.md$', re.I))
    web = os.path.isfile(os.path.join(root, 'docs', 'index.html'))  # docs/ may be a published web site
    if sheets:
        folder, why = os.path.dirname(max(sheets, key=os.path.getmtime)), 'the folder of the last sheet'
    elif os.path.isdir(os.path.join(root, 'records')):
        folder, why = os.path.join(root, 'records', 'qa'), 'records/ exists'
    elif os.path.isdir(os.path.join(root, 'docs')) and not web:
        folder, why = os.path.join(root, 'docs', 'qa'), 'docs/ exists'
    else:
        folder, why = os.path.join(root, 'qa'), 'docs/ is a web site' if web else 'no records/ or docs/'
    name = ('' if args.id == 'GQA' else args.id.lower() + '-') + slug + '-qa.md'
    logs = find_files(root, re.compile(r'^(rulings|decisions|decision-log)\.md$', re.I))
    rulings = logs[0] if logs else os.path.join(folder, 'rulings.md')
    specs = [f for f in find_files(root, re.compile(r'spec[^/]*\.md$|^requirements.*\.md$', re.I))
             if not re.search(r'changelog|review|test|template', os.path.basename(f), re.I)]
    specs.sort(key=os.path.getsize, reverse=True)
    spec = specs[0] if specs else os.path.join(root, 'docs' if not web else 'spec', 'spec.md')
    print('SHEET   %s   (%s)' % (shown(os.path.join(folder, name)), why))
    print('RULINGS %s   (%s)' % (shown(rulings), 'exists' if logs else 'new'))
    print('SPEC    %s   (%s)' % (shown(spec), 'exists' if specs else 'new'))
    for other in specs[1:4]:
        print('        other specification: %s' % shown(other))
    print('GIT     %s' % {'tracked': 'git takes this folder; if the repository is public, say so',
                          'ignored': 'git ignores this folder', 'none': 'not in a git repository'}[git_state(folder)])
    if cannot_save(folder):
        print('WARN a browser may refuse to save here; propose another folder: %s' % folder)
    if '.claude' + os.sep + 'worktrees' in folder:
        print('WARN this is a git worktree; the folder goes away with it. Prefer the main checkout')
    return 0


def cannot_save(folder):
    folder = os.path.abspath(folder).lower()
    bad = [tempfile.gettempdir(), os.environ.get('LOCALAPPDATA'), os.environ.get('APPDATA'),
           os.environ.get('SystemRoot'), os.environ.get('ProgramFiles')]
    return any(b and folder.startswith(os.path.abspath(b).lower()) for b in bad)


def take_settings(args, p, config):
    """Copy the options of init and config into the settings; report what does not fit."""
    if args.keep:
        config['keep'] = args.keep
        config['asked'] = True
    for name in ('to', 'note'):
        if getattr(args, name):
            config[name] = getattr(args, name)
    for name in ('rulings', 'spec'):
        path = getattr(args, name)
        if path:
            config[name] = os.path.relpath(os.path.abspath(path), p['folder']).replace(os.sep, '/')
    if config.get('keep') == 'separate':
        config.setdefault('to', 'rulings')
        if config['to'] in ('rulings', 'rulings-then-spec'):
            config.setdefault('rulings', 'rulings.md')
        if config['to'] in ('spec', 'rulings-then-spec') and not config.get('spec'):
            return 'give the specification with --spec <path>'
    for name in ('rulings', 'spec'):
        if config.get(name) and not all(ord(c) < 128 for c in os.path.basename(config[name])):
            return 'use an English file name: %s' % config[name]
    return None


def cmd_init(args):
    p = paths_of(args.sheet)
    if read_bytes(p['sheet']) is not None or read_bytes(p['draft']) is not None:
        print('ERROR the sheet or its draft exists already: %s. Use start.' % p['sheet'])
        return 2
    if not all(ord(c) < 128 for c in os.path.basename(p['sheet'])) or not p['sheet'].endswith('.md'):
        print('ERROR use an English file name that ends in .md: %s' % os.path.basename(p['sheet']))
        return 2
    if not re.match(r'^[A-Z]{0,8}GQA\d*$', args.id):
        print('ERROR the id reads GQA, or capital letters before it and a number after it (XGQA, XGQA2)')
        return 2
    config = {'id': args.id, 'language': args.lang, 'keep': 'gqa', 'asked': False}
    problem = take_settings(args, p, config)
    if problem:
        print('ERROR ' + problem)
        return 2
    os.makedirs(p['old'], exist_ok=True)
    save_config(p, config)
    words = TEXTS[args.lang]
    areas = [a.split('=', 1) for a in args.area or []]
    lines = ['# ' + args.title, '', words['made'].format(date=datetime.date.today().isoformat()), '',
             words['decisions'], '']
    for a in areas:
        lines += ['### [%s] %s' % (a[0], a[-1]), '']
    lines += [words['questions'], '']
    for n, a in enumerate(areas or [None]):
        if a:
            lines += ['### [%s] %s' % (a[0], a[-1]), '']
        lines += [words['question'].format(n=n + 1), '', words['scene'], ''] + words['options'] + ['', words['answer'], '']
    lines += [words['free'], '', words['free_note'], '', words['answer']]
    write_lines(p['draft'], [config['id'], ''] + set_state(structure(lines, config), config))
    if cannot_save(p['folder']):
        print('WARN a browser may refuse to save in this folder: %s' % p['folder'])
    print('DRAFT   %s' % p['draft'])
    print('Write the questions over the {{...}} parts and copy the block for more (leave the marks to finish), '
          'then run: finish %s' % args.sheet)
    return 0


def cmd_config(args):
    p = paths_of(args.sheet)
    config = load_config(p)
    if config is None:
        print('ERROR no settings yet; run init or start first')
        return 2
    problem = take_settings(args, p, config)
    if problem:
        print('ERROR ' + problem)
        return 2
    save_config(p, config)
    print(json.dumps(config, ensure_ascii=False))
    return 0


def cmd_move(args):
    a, b = paths_of(args.sheet), paths_of(args.new)
    if read_bytes(a['sheet']) is None and read_bytes(a['draft']) is None:
        print('ERROR no such sheet: %s' % a['sheet'])
        return 2
    if read_bytes(b['sheet']) is not None:
        print('ERROR a file is there already: %s' % b['sheet'])
        return 2
    config = load_config(a)
    os.makedirs(b['old'], exist_ok=True)
    for name in ('rulings', 'spec'):
        target = resolve(a, config.get(name)) if config else None
        if target and name == 'rulings' and os.path.dirname(target) == a['folder']:
            new = os.path.join(b['folder'], os.path.basename(target))
            if os.path.isfile(target) and not os.path.exists(new):
                shutil.move(target, new)
            target = new
        if target:
            config[name] = os.path.relpath(target, b['folder']).replace(os.sep, '/')
    for name in os.listdir(a['old']) if os.path.isdir(a['old']) else []:
        if re.match(re.escape(a['stem']) + r'[._]', name):
            shutil.move(os.path.join(a['old'], name), os.path.join(b['old'], b['stem'] + name[len(a['stem']):]))
    if os.path.exists(a['sheet']):
        shutil.move(a['sheet'], b['sheet'])
    if config:
        os.remove(a['config'])
        save_config(b, config)
    print('OK moved to %s' % b['sheet'])
    return 0


def main(argv):
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, 'reconfigure'):
            stream.reconfigure(encoding='utf-8', errors='replace')
    parser = argparse.ArgumentParser(prog='gqa.py', description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest='command', required=True)

    def add(name, run, sheet=True):
        s = sub.add_parser(name)
        s.set_defaults(run=run)
        if sheet:
            s.add_argument('sheet')
        return s

    def settings(s):
        s.add_argument('--keep', choices=KEEP, help='where decisions stay: in the sheet, or in another file')
        s.add_argument('--to', choices=TO, help='with --keep separate: which file')
        s.add_argument('--rulings', help='path of the rulings file')
        s.add_argument('--spec', help='path of the specification')
        s.add_argument('--note', help='the user\'s words when the choice is "other"')

    s = add('suggest', cmd_suggest, sheet=False)
    s.add_argument('--topic', required=True, help='the topic in English, for the file name')
    s.add_argument('--id', default='GQA')
    s.add_argument('--root', default='.', help='the project folder')
    s = add('init', cmd_init)
    s.add_argument('--title', required=True)
    s.add_argument('--id', default='GQA')
    s.add_argument('--lang', choices=sorted(TEXTS), default='en')
    s.add_argument('--area', action='append', metavar='id=Name')
    settings(s)
    settings(add('config', cmd_config))
    s = add('start', cmd_start)
    s.add_argument('--fresh', action='store_true', help='drop an unfinished draft')
    s.add_argument('--owner-said', metavar='WORDS', help='the user said that they are done, or asked for this change')
    s.add_argument('--not-sent', action='store_true', help='the user has not got this version yet')
    s = add('said', cmd_said)
    s.add_argument('number', help='the number of the question')
    s.add_argument('words', help='what the user wrote in the chat, word for word')
    s.add_argument('--area', help='the area of a question that the sheet does not hold')
    s.add_argument('--older', action='store_true', help='the user saved another answer in the sheet after this one')
    s = add('open', cmd_open)
    s.add_argument('--browser', choices=('Default', 'Edge', 'Chrome', 'Firefox'), default='Default')
    s = add('merge', cmd_merge)
    s.add_argument('copy', nargs='?', help='the copy with the answers; left out: the one beside the sheet')
    s.add_argument('--actor', default='session')
    s.add_argument('--wait', type=float, default=100)
    s = add('finish', cmd_finish)
    s.add_argument('--actor', default='session', help='your name in the lock')
    s.add_argument('--area', action='append', help='the areas that you own; others only warn')
    s.add_argument('--sure', action='append', metavar='3,6',
                   help='questions that you have read again after a finding, and that are right as they are')
    s.add_argument('--split', action='store_true',
                   help='once, for an old sheet: move all that the user has seen in the decisions part, in any form, to the rulings file')
    s.add_argument('--urgent', action='append', metavar='3', help='an open question that the user should answer first')
    s.add_argument('--wait', type=float, default=100, help='seconds to wait for the lock')
    add('check', cmd_check).add_argument('--area', action='append')
    s = sub.add_parser('status')
    s.add_argument('sheet', nargs='+')
    s.set_defaults(run=cmd_status)
    add('move', cmd_move).add_argument('new')
    args = parser.parse_args(argv[1:])
    return args.run(args)


if __name__ == '__main__':
    sys.exit(main(sys.argv))
