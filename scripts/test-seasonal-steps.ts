// S859c: a rental's own steps and photos for seasonal tenant notes.
// Run: npx tsx scripts/test-seasonal-steps.ts
import { readFileSync } from "node:fs";
import {
  appendRentalSteps,
  cleanPhotoIds,
  cleanSteps,
  isImageMime,
  isSeasonalStepEventKey,
  MAX_STEP_PHOTOS,
  SEASONAL_STEP_ITEMS,
} from "../lib/seasonal-steps";
import { COMPLIANCE_CALENDAR_ITEMS, complianceApplicabilityForEventKey, dueComplianceItems } from "../lib/compliance-calendar";
import { getNotificationEvent } from "../lib/notifications";

let passed = 0;
let failed = 0;
function ok(name: string, cond: boolean) {
  if (cond) passed++;
  else {
    failed++;
    console.error(`FAIL: ${name}`);
  }
}

// Every step item is a real, scheduled, drafted tenant note.
for (const item of SEASONAL_STEP_ITEMS) {
  const ev = getNotificationEvent(item.eventKey);
  ok(`${item.eventKey} is registered`, !!ev && ev.audience === "tenant" && ev.sendMode === "approve_to_send");
  ok(`${item.eventKey} is on the calendar`, COMPLIANCE_CALENDAR_ITEMS.some((c) => c.eventKey === item.eventKey));
  ok(`${item.eventKey} has a place rule`, complianceApplicabilityForEventKey(item.eventKey) != null);
  ok(`${item.label} has no em dash`, !(item.label + item.hint).includes("—"));
}
ok("heat note due Sep 25", dueComplianceItems("2026-09-25").some((d) => d.item.eventKey === "leasing.seasonal_heat_on"));
ok("heat note opens Sep 11", dueComplianceItems("2026-09-11").some((d) => d.item.eventKey === "leasing.seasonal_heat_on"));
ok("heat note not due Sep 10", !dueComplianceItems("2026-09-10").some((d) => d.item.eventKey === "leasing.seasonal_heat_on"));
ok("heat note not due in May", !dueComplianceItems("2026-05-10").some((d) => d.item.eventKey === "leasing.seasonal_heat_on"));
const heat = getNotificationEvent("leasing.seasonal_heat_on");
ok("heat copy has no em dash", !!heat && !(heat.defaultBody + heat.defaultSubject).includes("—"));

ok("known key", isSeasonalStepEventKey("leasing.seasonal_water_shutoff"));
ok("unknown key refused", !isSeasonalStepEventKey("leasing.seasonal_dryer_vent") && !isSeasonalStepEventKey(null));

ok("blank steps -> null", cleanSteps("   \n ") === null && cleanSteps(undefined) === null);
ok("steps trimmed", cleanSteps("  close one valve \r\n") === "close one valve");
ok("steps capped", (cleanSteps("x".repeat(5000)) ?? "").length === 2000);

const allowed = new Set(["a", "b", "c", "d", "e"]);
ok("photo ids: only allowed, no repeats", JSON.stringify(cleanPhotoIds(["a", "zzz", "a", "b"], allowed)) === JSON.stringify(["a", "b"]));
ok("photo ids capped", cleanPhotoIds(["a", "b", "c", "d", "e"], allowed).length === MAX_STEP_PHOTOS);
ok("image mime", isImageMime("image/jpeg") && !isImageMime("application/pdf") && !isImageMime(null));

const body = "Hi Sam,\n\nIt is time to turn off the outdoor water.\n\nThanks,\nDavis Muscovitch Rentals";
ok("no steps, no photos -> unchanged", appendRentalSteps(body, null, []) === body);
const one = appendRentalSteps(body, "Close the red handle on the copper pipe. Not both.", ["https://x/1.jpg"]);
ok("steps go before the sign-off", one.indexOf("How to do it in your unit:") < one.indexOf("Thanks,"));
ok("one photo line", one.includes("Photo: https://x/1.jpg"));
ok("sign-off kept", one.endsWith("Thanks,\nDavis Muscovitch Rentals"));
const two = appendRentalSteps(body, null, ["https://x/1.jpg", "https://x/2.jpg"]);
ok("two photos numbered", two.includes("Photos:\n1. https://x/1.jpg\n2. https://x/2.jpg") && !two.includes("How to do it"));
ok("no sign-off -> appended at end", appendRentalSteps("Hello", "Do it", []).endsWith("How to do it in your unit:\nDo it"));

// Wiring.
const cron = readFileSync("app/api/cron/compliance-calendar/route.ts", "utf8");
ok("cron reads saved steps", cron.includes('from("property_seasonal_steps")') && cron.includes("appendRentalSteps("));
ok("cron signs photo links for a long time", cron.includes("STEP_PHOTO_LINK_SECONDS"));
const page = readFileSync("app/dashboard/properties/[id]/page.tsx", "utf8");
ok("rental page shows the section", page.includes('id="seasonal-steps"') && page.includes("<SeasonalStepsSection"));
const action = readFileSync("app/dashboard/properties/[id]/seasonal-steps-actions.ts", "utf8");
ok("save checks the role", action.includes('requireCapability("manage_properties"'));
ok("save only takes this rental's images", action.includes('.eq("property_id", propertyId)') && action.includes("isImageMime"));
const mig = readFileSync("supabase/migrations/0349_property_seasonal_steps.sql", "utf8");
ok("table is per org under RLS", mig.includes("enable row level security") && mig.includes("user_org_ids()"));
ok("one row per rental per note", mig.includes("unique (property_id, event_key)"));
ok("anon has no access", mig.includes("revoke all on public.property_seasonal_steps from anon"));

console.log(`\nseasonal-steps: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
