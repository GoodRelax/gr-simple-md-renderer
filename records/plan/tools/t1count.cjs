// T1 counter (read-only). usage: node t1count.cjs <acorn-dir> <srcdir>
const acorn = require(process.argv[2]); const fs = require("fs"); const path = require("path");
const root = process.argv[3];
function walkDir(d, out = []) { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walkDir(p, out); else if (f.name.endsWith(".js")) out.push(p); } return out; }
const files = walkDir(root);
const FN = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);
const BR = new Set(["IfStatement", "ConditionalExpression", "ForStatement", "ForInStatement", "ForOfStatement", "WhileStatement", "DoWhileStatement", "CatchClause"]);
const NEST = new Set(["IfStatement", "ForStatement", "ForInStatement", "ForOfStatement", "WhileStatement", "DoWhileStatement", "SwitchStatement", "TryStatement"]);
function kids(n) { const r = []; for (const k in n) { if (k === "type" || k === "start" || k === "end" || k === "loc") continue; const v = n[k]; if (Array.isArray(v)) v.forEach((x) => x && typeof x.type === "string" && r.push(x)); else if (v && typeof v.type === "string") r.push(v); } return r; }
const res = { files: 0, fns: 0, big: [], nest: [], magic: 0, magicFiles: {} };
for (const f of files) {
  const src = fs.readFileSync(f, "utf8"); let ast;
  try { ast = acorn.parse(src, { ecmaVersion: "latest", sourceType: "module", locations: true }); } catch (e) { res.parseErr = (res.parseErr || []).concat(f); continue; }
  res.files++;
  const rel = path.relative(root, f).split(path.sep).join("/");
  (function visit(n, parent, fnInfo) {
    if (FN.has(n.type) || (n.type === "MethodDefinition")) {}
    let info = fnInfo;
    if (FN.has(n.type)) {
      // name
      let name = n.id?.name || (parent && (parent.type === "MethodDefinition" || parent.type === "Property") && parent.key?.name) || (parent && parent.type === "VariableDeclarator" && parent.id.name) || "(anonymous)";
      info = { name, file: rel, line: n.loc.start.line, lines: n.loc.end.line - n.loc.start.line + 1, branches: 0, depth: 0, maxDepth: 0 };
      res.fns++;
      kids(n).forEach((c) => visit(c, n, info)); // body
      // finalize
      info.branches += 1;
      if (info.lines > 50 || info.branches > 15) res.big.push({ f: info.file, name: info.name, line: info.line, lines: info.lines, branches: info.branches });
      if (info.maxDepth >= 4) res.nest.push({ f: info.file, name: info.name, line: info.line, depth: info.maxDepth });
      return;
    }
    if (info) {
      if (BR.has(n.type)) info.branches++;
      if (n.type === "SwitchCase" && n.test) info.branches++;
      if (n.type === "LogicalExpression") info.branches++;
      if (NEST.has(n.type)) { info.depth++; info.maxDepth = Math.max(info.maxDepth, info.depth); kids(n).forEach((c) => visit(c, n, info)); info.depth--; return; }
    }
    if (n.type === "Literal" && typeof n.value === "number") {
      const v = n.value; const inConstInit = parent && parent.type === "VariableDeclarator" && parent.init === n;
      const inNegConst = parent && parent.type === "UnaryExpression" && n.value === 1;
      if (![0, 1, -1, 2].includes(v) && !inConstInit && !(parent && parent.type === "Property" && false)) { res.magic++; res.magicFiles[rel] = (res.magicFiles[rel] || 0) + 1; }
    }
    kids(n).forEach((c) => visit(c, n, info));
  })(ast, null, null);
}
res.big.sort((a, b) => b.lines - a.lines); res.nest.sort((a, b) => b.depth - a.depth);
console.log(JSON.stringify(res));
