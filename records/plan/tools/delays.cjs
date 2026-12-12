// Count delayed tasks: statusDate is after the planned finish and actualFinish is empty (beta format).
// usage: node delays.cjs <plan.json>
"use strict";
const fs = require("fs");
const doc = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const s = doc.scheduleData;
const status = s.project.statusDate;
const late = s.tasks.filter((t) => t.finish && t.finish < status && !t.actualFinish);
console.log("statusDate", status, "delayed", late.length);
for (const t of late) {
  const h = ((Date.parse(status) - Date.parse(t.finish)) / 36e5).toFixed(1);
  console.log(`  uid ${t.uid} | ${t.name} | planned finish ${t.finish} | late ${h} h`);
}
