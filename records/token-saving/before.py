"""python before.py <folder> <from> <to> [team]: the numbers of one period, for Before and After."""
import csv, gzip, sys, collections, datetime as d
F, A, B = sys.argv[1:4]; T = sys.argv[4] if len(sys.argv) > 4 else "GRSMD"
R = [r for r in csv.DictReader(gzip.open(F + "/calls.csv.gz", "rt", encoding="utf-8")) if A <= r["time_jst"] < B and r["team"] == T]
h = (d.datetime.fromisoformat(B) - d.datetime.fromisoformat(A)).total_seconds() / 3600
f = lambda k, q=lambda r: True: sum(float(r[k]) for r in R if q(r))
ag = lambda r: r["kind"] == "agent"; w = lambda r: float(r["write_5m"]) + float(r["write_1h"])
W = sum(w(r) for r in R if ag(r)); RW = sum(w(r) for r in R if ag(r) and r["is_full_rewrite"] == "1")
print(f"{T} {A} to {B} ({h:.1f} h)")
print(f"cost at API prices, USD: {f('usd_api_price'):.0f} ({f('usd_api_price')/h:.1f} per hour); agents {f('usd_api_price',ag):.0f}, sessions {f('usd_api_price',lambda r: not ag(r)):.0f}")
print(f"agents: {len({r['worker'] for r in R if ag(r)})} workers, {sum(map(ag,R))} calls; tokens M: written {W/1e6:.1f}, read {f('cache_read',ag)/1e6:.0f}, output {f('output',ag)/1e6:.1f}")
n = sum(1 for r in R if ag(r) and r["is_full_rewrite"] == "1")
print(f"full rewrites of the context: {n}, {RW/1e6:.1f} M tokens = {RW/W*100 if W else 0:.0f}% of the written tokens, mean {RW/max(n,1)/1e3:.0f} k")
g = [r for r in R if ag(r) and float(r["gap_s"]) >= 300]; print(f"gaps of 5 min or more: {len(g)}, rewritten after them: {sum(r['is_full_rewrite']=='1' for r in g)}; calls that poll: {sum(r['is_polling']=='1' for r in R if ag(r))}")
B10 = collections.defaultdict(set)
for r in R:
    if ag(r): B10[r["time_jst"][:16]].add(r["worker"])
if B10: print(f"workers in the same minute: max {max(map(len,B10.values()))}")
