// Validate a GRS JSON document (beta format, schemaVersionUtc) against the schema (ajv 2020)
// and the main structural invariants.
// usage: node check-plan.cjs <ajv-dir> <schema.json> <doc.json>
"use strict";
const fs = require("fs");
const path = require("path");
const [, , ajvDir, schemaPath, docPath] = process.argv;
const Ajv2020 = require(path.join(ajvDir, "dist", "2020.js")).default;
const schema = JSON.parse(fs.readFileSync(schemaPath, "utf8"));
const doc = JSON.parse(fs.readFileSync(docPath, "utf8"));
const ajv = new Ajv2020({ allErrors: true, strict: false, validateFormats: false });
const ok = ajv.validate(schema, doc);
console.log("schema:", ok ? "0 errors" : ajv.errors.length + " errors");
if (!ok) for (const e of ajv.errors.slice(0, 20)) console.log("  ", e.instancePath, e.message);

const s = doc.scheduleData;
const errs = [];
const uids = s.tasks.map((t) => t.uid);
if (new Set(uids).size !== uids.length) errs.push("task uid duplicate");
const gids = s.taskGroups.map((g) => g.id);
if (new Set(gids).size !== gids.length) errs.push("group id duplicate");
for (const t of s.tasks) {
  const links = t.predecessorLinks || [];
  for (const l of links) if (!uids.includes(l.predecessorUid)) errs.push("predecessor missing " + t.uid);
  const gid = t.grs && t.grs.taskGroupId;
  if (!gid || !gids.includes(gid)) errs.push("task group missing " + t.uid);
  if (t.start && t.finish && t.finish < t.start) errs.push("finish before start " + t.uid);
  if (t.milestone && t.start !== t.finish) errs.push("milestone start!=finish " + t.uid);
  const last = t.actualFinish || t.stop;
  if (t.actualStart && last && last < t.actualStart) errs.push("actual finish before actual start " + t.uid);
  if (t.actualFinish && t.stop) errs.push("stop with actualFinish " + t.uid);
}
const depth = (g) => (g.parentTaskGroupId ? 1 + depth(s.taskGroups.find((x) => x.id === g.parentTaskGroupId)) : 1);
for (const g of s.taskGroups) {
  if (g.parentTaskGroupId && !gids.includes(g.parentTaskGroupId)) errs.push("group parent missing " + g.name);
  else if (depth(g) > 3) errs.push("group depth > 3 " + g.name);
}
if (s.taskGroups.length < 1) errs.push("no task group");
if (s.highestIssuedUid < Math.max(...uids)) errs.push("highestIssuedUid < max uid");
if (Object.keys(doc)[0] !== "$schema") errs.push("$schema not first key");
console.log("invariants:", errs.length ? errs.join("; ") : "0 errors");
console.log("tasks", s.tasks.length, "milestones", s.tasks.filter((t) => t.milestone).length,
  "groups", s.taskGroups.length, "links", s.tasks.reduce((n, t) => n + (t.predecessorLinks || []).length, 0));
process.exitCode = ok && !errs.length ? 0 : 1;
