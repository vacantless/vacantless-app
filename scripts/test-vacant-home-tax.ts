// S856b: Toronto Vacant Home Tax on each rental. Run: npx tsx scripts/test-vacant-home-tax.ts
import { readFileSync } from "node:fs";
import {
  cleanVhtNumber,
  occupiedDays,
  undeclaredFor,
  vhtPeriod,
  vhtPropertyList,
  vhtSuggestion,
  vhtYearForReminder,
  vhtBuildingKey,
} from "@/lib/vacant-home-tax";
import { dueComplianceItems, LANDLORD_CALENDAR_ITEMS, isVacantHomeTaxEventKey } from "@/lib/compliance-calendar";
import { getNotificationEvent } from "@/lib/notifications";
let p = 0, f = 0;
function ok(n: string, c: boolean, g?: unknown) { if (c) p++; else { f++; console.log("FAIL", n, JSON.stringify(g ?? "")); } }

// Which year is being declared.
ok("Dec 2 2026: 2026 open, due Apr 30 2027", JSON.stringify(vhtPeriod("2026-12-02")) === JSON.stringify({ year: 2026, due: "2027-04-30", open: true }));
ok("Nov 2 opens the year", vhtPeriod("2026-11-02")?.year === 2026 && vhtPeriod("2026-11-02")?.open === true);
ok("Mar 1 2027: still 2026, open", JSON.stringify(vhtPeriod("2027-03-01")) === JSON.stringify({ year: 2026, due: "2027-04-30", open: true }));
ok("Apr 30 is the last day", vhtPeriod("2027-04-30")?.year === 2026 && vhtPeriod("2027-04-30")?.open === true);
ok("May 1: closed until November", JSON.stringify(vhtPeriod("2027-05-01")) === JSON.stringify({ year: 2027, due: "2028-04-30", open: false }));
ok("Nov 1: still closed", vhtPeriod("2026-11-01")?.open === false);
ok("bad date -> null", vhtPeriod("Dec 2") === null);

// Reminder years.
ok("open email is about its own year", vhtYearForReminder("leasing.landlord_vacant_home_tax_open", 2026) === 2026);
ok("60 and 30 day emails are about the year before", vhtYearForReminder("leasing.landlord_vacant_home_tax_60d", 2027) === 2026 && vhtYearForReminder("leasing.landlord_vacant_home_tax_30d", 2027) === 2026);
ok("VHT keys recognised", isVacantHomeTaxEventKey("leasing.landlord_vacant_home_tax_open") && !isVacantHomeTaxEventKey("leasing.landlord_fire_safety"));

// Occupancy from tenancies.
ok("whole year", occupiedDays([{ start_date: "2025-06-01", end_date: null }], 2026) === 365);
ok("overlaps counted once", occupiedDays([{ start_date: "2026-01-01", end_date: "2026-03-31" }, { start_date: "2026-03-01", end_date: "2026-04-30" }], 2026) === 120);
ok("back-to-back joined", occupiedDays([{ start_date: "2026-01-01", end_date: "2026-01-31" }, { start_date: "2026-02-01", end_date: "2026-02-28" }], 2026) === 59);
ok("bad start ignored", occupiedDays([{ start_date: null, end_date: null }], 2026) === 0);
ok("occupied when over half the year", vhtSuggestion([{ start_date: "2026-01-01", end_date: "2026-07-31" }], 2026).kind === "occupied");
ok("check when under half", vhtSuggestion([{ start_date: "2026-09-01", end_date: null }], 2026).kind === "check");
ok("none when no tenancy", vhtSuggestion([], 2026).kind === "none");
ok("suggestion names the year and never says it filed", /2026/.test(vhtSuggestion([], 2026).line) && !/declared for you|we filed/i.test(vhtSuggestion([], 2026).line));

// Which rentals still need it.
const props = [
  { id: "a", address: "50 Glenrose Ave, Toronto, ON", vht_declared_year: 2026 },
  { id: "b", address: "18 Shorncliffe Ave, Toronto, ON", vht_declared_year: 2025 },
  { id: "c", address: "506 Manning Ave, Toronto, ON", vht_declared_year: null },
];
ok("declared rentals skipped", undeclaredFor(props, 2026).map((x) => x.id).join() === "b,c");
ok("list for the email", vhtPropertyList(undeclaredFor(props, 2026)) === "- 18 Shorncliffe Ave\n- 506 Manning Ave");

// S856c: one declaration per building; archived and owner-declared rentals left out.
const manning = [
  { id: "m1", address: "506 Manning Avenue, Unit 1 (Main), Toronto, ON M6G 2V7", vht_declared_year: null },
  { id: "m2", address: "506 Manning Avenue, Unit 2 (Upper), Toronto, ON M6G 2V7", vht_declared_year: null },
  { id: "m3", address: "506 Manning Avenue, Unit 3 (Lower), Toronto, ON M6G 2V7", vht_declared_year: null },
  { id: "t1", address: "TEST Stripe Unit, Toronto ON", vht_declared_year: null, archived: true },
  { id: "g", address: "50 Glenrose Ave, Unit B, Toronto, ON", vht_declared_year: null, vht_owner_declares: true },
  { id: "s", address: "251 Manitoba St, Suite 124, Toronto, ON M8Y 0C7", vht_declared_year: null },
];
const pend = undeclaredFor(manning, 2026);
ok("three Manning units are one building", pend.filter((x) => x.id.startsWith("m")).length === 1 && pend[0].units === 3, pend);
ok("archived left out", !pend.some((x) => x.id === "t1"));
ok("owner-declared left out", !pend.some((x) => x.id === "g"));
ok("email shows the building once with its units", vhtPropertyList(pend) === "- 506 Manning Avenue: 3 units\n- 251 Manitoba St");
ok("one unit marked covers the building", undeclaredFor([{ ...manning[0], vht_declared_year: 2026 }, manning[1], manning[2]], 2026).length === 0);
ok("building key", vhtBuildingKey("506 Manning Avenue, Unit 2 (Upper), Toronto") === "506 manning avenue" && vhtBuildingKey("50 Glenrose Ave, Unit B") !== vhtBuildingKey("52 Glenrose Ave, Unit A"));
const actions = readFileSync("app/dashboard/properties/[id]/vht-actions.ts", "utf8");
ok("I declared marks every unit at the address", /markVhtDeclared[\s\S]*updateBuilding\(/.test(actions) && actions.includes('.in("id", ids)'));
ok("owner switch exists", actions.includes("export async function setVhtOwnerDeclares"));
const mig2 = readFileSync("supabase/migrations/0345_vht_owner_declares.sql", "utf8");
ok("0345 is additive", !/drop |delete |truncate /i.test(mig2) && mig2.includes("vht_owner_declares boolean"));
ok("numbers keep digits only", cleanVhtNumber("1904 06-2-340") === "1904062340");
ok("blank number -> null", cleanVhtNumber("  ") === null);

// The open email.
const open = LANDLORD_CALENDAR_ITEMS.find((i) => i.eventKey === "leasing.landlord_vacant_home_tax_open");
ok("open email scheduled Nov 2", open?.anchorMonth === 11 && open?.anchorDay === 2);
ok("due on Nov 2", dueComplianceItems("2026-11-02", LANDLORD_CALENDAR_ITEMS).some((d) => d.item.eventKey === "leasing.landlord_vacant_home_tax_open" && d.seasonYear === 2026));
ok("not due Nov 1", !dueComplianceItems("2026-11-01", LANDLORD_CALENDAR_ITEMS).some((d) => d.item.eventKey === "leasing.landlord_vacant_home_tax_open"));
const ev = getNotificationEvent("leasing.landlord_vacant_home_tax_open");
ok("open event registered with the list token", !!ev && ev.audience === "operator" && ev.defaultBody.includes("{{vht_properties}}") && ev.defaultSubject.includes("{{vht_year}}"));
for (const k of ["leasing.landlord_vacant_home_tax_60d", "leasing.landlord_vacant_home_tax_30d"]) {
  const e = getNotificationEvent(k);
  ok(`${k} lists the rentals and no longer says it opens`, !!e && e.defaultBody.includes("{{vht_properties}}") && !/opens/i.test(e.defaultSubject));
}

// Wiring.
const cron = readFileSync("app/api/cron/compliance-calendar/route.ts", "utf8");
ok("cron skips a VHT email when every Toronto rental is declared", cron.includes("vhtPending(complianceProperties, d.item.eventKey, d.seasonYear).length > 0"));
ok("cron fills the list token", cron.includes("vars.vht_properties = vhtPropertyList("));
const page = readFileSync("app/dashboard/properties/[id]/page.tsx", "utf8");
ok("rental page shows the card", page.includes("<VacantHomeTaxCard propertyId={p.id} address={p.address} result={searchParams.vht} />"));
const card = readFileSync("app/dashboard/properties/[id]/vht-card.tsx", "utf8");
ok("card is Toronto only and links the City", card.includes("if (!propertyIsToronto({ address })) return null;") && card.includes("VHT_PAGE_URL"));
const mig = readFileSync("supabase/migrations/0344_vacant_home_tax.sql", "utf8");
ok("0344 is additive", !/drop |delete |truncate /i.test(mig) && mig.includes("vht_declared_year integer"));

console.log(`vacant-home-tax: ${p} passed, ${f} failed`);
if (f) process.exit(1);
