import { readFileSync } from "node:fs";
import { LTB_CHECK_BEFORE_SERVING } from "../lib/ltb-check";

let pass = 0;
let fail = 0;
function ok(name: string, cond: boolean) {
  if (cond) pass++;
  else {
    fail++;
    console.log("FAIL: " + name);
  }
}

const page = readFileSync("app/dashboard/tenancies/[id]/page.tsx", "utf8");
ok("line says to check names, dates and amounts", LTB_CHECK_BEFORE_SERVING.includes("Check every name, date and amount"));
ok("line says it is not legal advice", LTB_CHECK_BEFORE_SERVING.includes("It is not legal advice"));
ok("line points to a lawyer or licensed paralegal", LTB_CHECK_BEFORE_SERVING.includes("lawyer or a licensed paralegal"));
ok("no em dash", !LTB_CHECK_BEFORE_SERVING.includes("\u2014"));
const notices = page.indexOf('title="LTB notices"');
const line = page.indexOf("{LTB_CHECK_BEFORE_SERVING}");
const firstForm = page.indexOf("<TenancyN4Section");
ok("the line sits inside LTB notices, above the first form", notices > 0 && line > notices && line < firstForm);

console.log(`s868d-ltb-check: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
