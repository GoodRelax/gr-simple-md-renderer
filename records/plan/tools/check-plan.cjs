// Validate a GRS JSON document against the schema (ajv 2020) and the main IV- invariants.
// usage: node check-plan.js <ajv-dir> <schema.json> <doc.json>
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

const s = doc.schedule;
const errs = [];
const uids = s.tasks.map((t) => t.uid);
if (new Set(uids).size !== uids.length) errs.push("IV-1 task uid duplicate");
const gids = s.taskGroups.map((g) => g.id);
if (new Set(gids).size !== gids.length) errs.push("IV-1 group id duplicate");
for (const t of s.tasks) {
  for (const d of t.dependencies) if (!uids.includes(d.predecessorUid)) errs.push("IV-2 dep " + t.uid);
  if (s.taskGroupMembers.filter((m) => m.taskUid === t.uid).length !== 1) errs.push("IV-6 " + t.uid);
  const v = s.taskVisuals.filter((m) => m.taskUid === t.uid);
  if (v.length !== 1) errs.push("IV-23 " + t.uid);
  else if (v[0].shapeKind !== null && (v[0].shapeKind === "milestone") !== t.milestone) errs.push("IV-22 " + t.uid);
  if (t.start && t.finish && t.finish < t.start) errs.push("IV-10 " + t.uid);
  if (t.milestone && t.start !== t.finish) errs.push("milestone start!=finish " + t.uid);
  if ((t.fadeInDays || t.fadeOutDays) && !t.finish) errs.push("IV-11 " + t.uid);
  if (t.fadeInDays || t.fadeOutDays) {
    const days = (new Date(t.finish) - new Date(t.start)) / 864e5;
    if ((t.fadeInDays || 0) + (t.fadeOutDays || 0) > days) errs.push("IV-12 " + t.uid);
  }
  const last = t.actualFinish || t.stop;
  if (t.actualStart && last && last < t.actualStart) errs.push("IV-21 " + t.uid);
  if (t.actualFinish && t.stop) errs.push("stop with actualFinish " + t.uid);
  if (t.parentTaskUid !== null && !uids.includes(t.parentTaskUid)) errs.push("IV-2 parent " + t.uid);
}
for (const m of s.taskGroupMembers) if (!gids.includes(m.taskGroupId)) errs.push("IV-2 member " + m.taskUid);
const depth = (g) => (g.parentId ? 1 + depth(s.taskGroups.find((x) => x.id === g.parentId)) : 1);
for (const g of s.taskGroups) {
  if (g.parentId && !gids.includes(g.parentId)) errs.push("IV-2 group parent " + g.name);
  if (depth(g) > 3) errs.push("IV-5 depth " + g.name);
  if (g.name === null && g.derivedFromTaskUid === null) errs.push("IV-8 " + g.id);
}
for (const v of s.taskVisuals) if (v.fillColor === "transparent" && v.strokeColor === "transparent") errs.push("IV-9 " + v.taskUid);
if (s.taskGroups.length < 1) errs.push("IV-20");
if (!s.calendars.some((c) => c.weekDays.some((w) => w.dayWorking))) errs.push("IV-17");
const maxUid = Math.max(...uids, ...s.calendars.map((c) => c.uid));
if (s.project.uidHighWaterMark < maxUid) errs.push("uidHighWaterMark < max uid");
if (Object.keys(doc)[0] !== "$schema") errs.push("$schema not first key");
console.log("invariants:", errs.length ? errs.join("; ") : "0 errors");
console.log("tasks", s.tasks.length, "milestones", s.tasks.filter((t) => t.milestone).length,
  "groups", s.taskGroups.length, "deps", s.tasks.reduce((n, t) => n + t.dependencies.length, 0));
process.exitCode = ok && !errs.length ? 0 : 1;
