// S878e: Download everything, and that its rent roll pastes straight back in.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildExportEntries, cell, dollars } from "../lib/export-everything";
import { parseBulkRentals } from "../lib/bulk-rentals";
import { buildZip } from "../lib/zip";

assert.equal(cell("a,b"), '"a,b"');
assert.equal(cell('say "hi"'), '"say ""hi"""');
assert.equal(cell("=SUM(A1)"), "'=SUM(A1)", "formulas are neutralised");
assert.equal(cell("-25.00"), "-25.00", "a negative number stays a number");
assert.equal(cell(null), "");
assert.equal(dollars(145000), "1450.00");
assert.equal(dollars(null), "");

const entries = buildExportEntries({
  orgName: "Test Rentals",
  todayIso: "2026-12-19",
  properties: [
    { id: "p1", address: "12 King St, Unit 1", status: "leased", rent_cents: 145000, beds: 2, baths: 1, archived_at: null },
    { id: "p2", address: "9 Oak Rd", status: "draft", rent_cents: 210000, beds: 3, baths: 2, archived_at: null },
    { id: "p3", address: "1 Old St", status: "draft", rent_cents: null, beds: null, baths: null, archived_at: "2026-01-01T00:00:00Z" },
  ],
  tenancies: [
    { id: "t1", property_id: "p1", status: "active", start_date: "2025-02-01", end_date: "2026-01-31", rent_cents: 145000, deposit_cents: 145000, last_rent_increase_date: "2026-02-01" },
  ],
  tenants: [{ tenancy_id: "t1", name: "Ava Lee", email: "ava@example.com", phone: "416-555-0100", is_primary: true }],
  payments: [{ tenancy_id: "t1", paid_on: "2026-12-01", period_month: "2026-12-01", amount_cents: 145000, method: "pad", source: "stripe", reference: "in_1", note: null }],
});
const names = entries.map((e) => e.name);
assert.deepEqual(names, ["README.txt", "rent-roll.csv", "rentals.csv", "tenancies.csv", "tenants.csv", "rent-received.csv"]);
const roll = entries.find((e) => e.name === "rent-roll.csv")!.data as string;
assert.ok(!roll.includes("1 Old St"), "archived rentals are not in the rent roll");
assert.ok((entries.find((e) => e.name === "rentals.csv")!.data as string).includes("1 Old St"), "but are in rentals.csv");

// The rent roll reads back with the same paste parser.
const back = parseBulkRentals(roll.replace(/\r\n/g, "\n"), { today: "2026-12-19" });
assert.ok(back.hadHeader);
const row = back.rows[0];
assert.equal(row.address, "12 King St, Unit 1");
assert.equal(row.rentCents, 145000);
assert.equal(row.tenantName, "Ava Lee");
assert.equal(row.tenantEmail, "ava@example.com");
assert.equal(row.leaseStart, "2025-02-01");
assert.equal(row.lastIncrease, "2026-02-01");
assert.equal(row.depositCents, 145000);
assert.deepEqual(back.unreadColumns, [], "every exported column is one the paste reads");

const zip = buildZip(entries, "2026-12-19");
assert.ok(zip.length > 100 && zip[0] === 0x50 && zip[1] === 0x4b, "a zip file");

const route = readFileSync("app/dashboard/export-everything/route.ts", "utf8");
assert.match(route, /currentUserCan\("view_reports"\)/);
assert.match(readFileSync("app/dashboard/properties/import/page.tsx", "utf8"), /href="\/dashboard\/export-everything"/);
const act = readFileSync("app/dashboard/properties/import/actions.ts", "utf8");
assert.match(act, /fillExistingRental/);
assert.match(act, /last_rent_increase_date: r\.lastIncrease/);
console.log("PASS test-s878e-rent-roll-export");
