// S856e: the viewing-times alert names each building and who waits on it.
// Run: npx tsx scripts/test-s856e-building-openings.ts
import { readFileSync } from "node:fs";
import { buildingOpeningsBlock } from "../lib/availability-tripwire";

let passed = 0;
let failed = 0;
function ok(name: string, cond: boolean, extra?: unknown) {
  if (cond) passed++;
  else {
    failed++;
    console.error(`FAIL: ${name}`, extra === undefined ? "" : JSON.stringify(extra));
  }
}

ok("no buildings -> empty", buildingOpeningsBlock([]) === "");

const one = buildingOpeningsBlock([
  { label: "833 Pillette Rd", open: 8, dayKeys: ["2026-12-04"], waitingNames: ["Tammy", "Allyson Shuba", "Noelle"] },
]);
ok(
  "one building, one day, three waiting",
  one === "By building:\n- 833 Pillette Rd: only Fri, Dec 4 (8 open times). Waiting: Tammy, Allyson Shuba and Noelle.",
  one,
);

const two = buildingOpeningsBlock([
  { label: "833 Pillette Rd", open: 8, dayKeys: ["2026-12-04", "2026-12-05"], waitingNames: [] },
  { label: "50 Glenrose Ave", open: 0, dayKeys: [], waitingNames: ["Sam"] },
]);
const lines = two.split("\n");
ok("emptiest building listed first", lines[1] === "- 50 Glenrose Ave: no open times. Waiting: Sam.", lines);
ok("two days listed, no waiting line", lines[2] === "- 833 Pillette Rd: Fri, Dec 4 and Sat, Dec 5 (8 open times).", lines);
ok("one time is singular", buildingOpeningsBlock([{ label: "A", open: 1, dayKeys: ["2026-12-04"], waitingNames: [] }]).includes("(1 open time)"));
ok("unnamed renters counted", buildingOpeningsBlock([{ label: "A", open: 0, dayKeys: [], waitingNames: ["Lee", ""] }]).includes("Waiting: Lee and 1 more."));
ok("no em dashes", !two.includes("—") && !one.includes("—"));

const route = readFileSync("app/api/cron/availability-tripwire/route.ts", "utf8");
ok("route builds the block", route.includes("buildingOpeningsBlock(") && route.includes('stage = "building_breakdown"'));
ok("route loads property_id on waiting renters", route.includes('"id, name, property_id, showings(id)"'));
ok("block rides in waiting_summary", route.includes("[waitingLine, buildingBlock]"));

console.log(`\ns856e-building-openings: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
