// S881w: property memory is rebuilt right after repair work is saved, and a
// failure there never fails the save.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const act = readFileSync("app/dashboard/maintenance/actions.ts", "utf8");
for (const fn of ["createWorkOrder", "updateWorkOrder", "setWorkOrderStatus", "approveIncidentReport", "completeDispatch"]) {
  const at = act.indexOf(`export async function ${fn}(`);
  assert.ok(at > 0, fn);
  const body = act.slice(at, act.indexOf("\n}\n", at));
  assert.match(body, /await refreshFactsForCurrentOrg\(\);\s*revalidatePath\(BASE\);/, `${fn} refreshes after its save`);
}
const ref = readFileSync("lib/property-facts-refresh.ts", "utf8");
assert.match(ref, /try \{[\s\S]*await syncDerivedFacts\(admin, org\.id\);[\s\S]*\} catch/, "never throws into the save");
assert.match(ref, /if \(!org \|\| !admin\) return;/);
console.log("PASS test-s881w-facts-keep-up");
