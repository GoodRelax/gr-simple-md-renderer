"""Export the token numbers of Claude Code transcripts, without any text of a conversation.

python export.py <out folder> [--since 2026-12-01]
calls.csv.gz: one row per model call.  daily.csv, agents.csv: sums.
"""
import csv, datetime as d, glob, gzip, hashlib, json, os, re, sys, collections
OUT = sys.argv[1]; SINCE = sys.argv[3] if len(sys.argv) > 3 else "2000-01-01"
ROOT = os.path.expanduser("~/.claude/projects")
PRICE = [("opus-5-5", 4, 20, .05), ("opus-5-6", 4, 20, .05), ("sonnet-5-5", 2, 10, .05), ("sonnet-5-6", 2, 10, .05), ("haiku-5-5", 1, 5, .1), ("fable", 10, 50, .1), ("opus", 5, 25, .1), ("sonnet", 3, 15, .1), ("haiku", 1, 5, .1)]
def price(m):
    for k, i, o, r in PRICE:
        if k in m: return i, o, r
    return 0, 0, 0
def team(p):
    p = p.lower()
    for k, t in (("simple-md", "GRSMD"), ("excalidraw", "GRWB"), ("whiteboard", "GRWB"), ("gr-scheduler", "GRS"), ("sw-maker", "T"), ("handover", "K")):
        if k in p: return t
    return "other"
POLL = re.compile(r"\bsleep\s+\d|Start-Sleep|wait-for|until \[|while \[")
rows = []; seen = set(); first = None
for f in glob.glob(ROOT + "/**/*.jsonl", recursive=True):
    rel = os.path.relpath(f, ROOT).replace("\\", "/"); sub = "/subagents/" in rel
    who = ("A" if sub else "S") + hashlib.sha256(rel.encode()).hexdigest()[:8]
    calls = {}; order = []
    for l in open(f, encoding="utf-8", errors="replace"):
        if '"usage"' not in l: continue
        try: x = json.loads(l)
        except ValueError: continue
        m = x.get("message") or {}; u = m.get("usage")
        if x.get("type") != "assistant" or not u or not x.get("timestamp"): continue
        k = m.get("id") or x.get("uuid"); t = d.datetime.fromisoformat(x["timestamp"].replace("Z", "+00:00"))
        poll = any(c.get("type") == "tool_use" and POLL.search(str((c.get("input") or {}).get("command", ""))) for c in m.get("content") or [] if isinstance(c, dict))
        if k in calls: calls[k][1] = t; calls[k][3] |= poll; calls[k][4] = u; continue
        calls[k] = [t, t, m.get("model") or "", poll, u]; order.append(k)
    prev = None; prevctx = 0
    for k in order:
        t, e, mo, poll, u = calls[k]; cc = u.get("cache_creation") or {}; w1 = cc.get("ephemeral_1h_input_tokens", 0) or 0
        w = u.get("cache_creation_input_tokens", 0) or 0; w5 = max(0, w - w1); r = u.get("cache_read_input_tokens", 0) or 0; i = u.get("input_tokens", 0) or 0; o = u.get("output_tokens", 0) or 0
        gap = (t - prev).total_seconds() if prev else -1; re_w = int(prevctx > 20000 and r < prevctx * .5)
        prev = e; prevctx = r + w + i
        if k in seen: continue
        seen.add(k); a, b, c = price(mo)
        usd = (i * a + w5 * a * 1.25 + w1 * a * 2 + r * a * c + o * b) / 1e6
        j = t + d.timedelta(hours=9)
        if j.strftime("%Y-%m-%d") < SINCE: continue
        rows.append([j.strftime("%Y-%m-%dT%H:%M:%S"), team(rel), "agent" if sub else "session", who, mo, i, w5, w1, r, o, round(gap, 1), re_w, int(poll), round(usd, 5)])
rows.sort(); os.makedirs(OUT, exist_ok=True)
H = "time_jst,team,kind,worker,model,input,write_5m,write_1h,cache_read,output,gap_s,is_full_rewrite,is_polling,usd_api_price".split(",")
with gzip.open(OUT + "/calls.csv.gz", "wt", encoding="utf-8", newline="") as g: w = csv.writer(g); w.writerow(H); w.writerows(rows)
def sums(key, name, head):
    D = collections.OrderedDict()
    for r in rows:
        v = D.setdefault(key(r), [0] * 10 + [r[0], r[0], set()])
        for n, q in enumerate((r[5], r[6], r[7], r[8], r[9])): v[n] += q
        v[5] += 1; v[6] += r[11]; v[7] += (r[6] + r[7]) * r[11]; v[8] += r[12]; v[9] += r[13]; v[11] = r[0]; v[12].add(r[3])
    with open(OUT + "/" + name, "w", encoding="utf-8", newline="") as g:
        w = csv.writer(g); w.writerow(head + "input,write_5m,write_1h,cache_read,output,calls,full_rewrites,rewritten_tokens,polling_calls,usd_api_price,first,last,workers".split(","))
        for k, v in D.items(): w.writerow(list(k) + [round(q, 2) for q in v[:10]] + [v[10], v[11], len(v[12])])
sums(lambda r: (r[0][:10], r[1], r[2]), "daily.csv", ["date", "team", "kind"])
sums(lambda r: (r[1], r[2], r[3], r[4]), "agents.csv", ["team", "kind", "worker", "model"])
print(len(rows), rows[0][0], rows[-1][0])
