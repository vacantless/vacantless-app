// S881i: units at one address with different roll numbers are separate
// Vacant Home Tax declarations. Run: npx tsx scripts/test-s881i-vht-rolls.ts
import assert from "node:assert/strict";
import { undeclaredFor, vhtDeclarationGroups } from "../lib/vacant-home-tax";

// A triplex: one address, no roll numbers (or one shared number) is one declaration.
const triplex = [
  { id: "a", address: "506 Manning Avenue, Unit 1 (Main), Toronto" },
  { id: "b", address: "506 Manning Avenue, Unit 2 (Upper), Toronto" },
  { id: "c", address: "506 Manning Avenue, Unit 3 (Lower), Toronto", vht_roll_number: "1904 041 290 00300" },
];
assert.equal(vhtDeclarationGroups(triplex).length, 1);
assert.equal(undeclaredFor([{ ...triplex[0], vht_declared_year: 2026 }, triplex[1], triplex[2]], 2026).length, 0, "one unit marked covers the triplex");

// Two condos in one tower: two rolls, two declarations.
const condos = [
  { id: "x", address: "59 Dupont Street, Suite 301, Toronto", vht_roll_number: "1904052110004010000" },
  { id: "y", address: "59 Dupont Street, Suite 802, Toronto", vht_roll_number: "1904052110009020000" },
];
assert.equal(vhtDeclarationGroups(condos).length, 2);
const left = undeclaredFor([{ ...condos[0], vht_declared_year: 2026 }, condos[1]], 2026);
assert.deepEqual(left.map((p) => p.id), ["y"], "declaring one condo does not declare the other");
assert.equal(left[0].units, 1);

// Spacing in the number does not make two rolls out of one.
assert.equal(vhtDeclarationGroups([{ ...condos[0], vht_roll_number: "1904 052 110 004 010 000" }, { ...condos[0], id: "x2" }]).length, 1);

// Mixed: where the address has two rolls, a unit with none stands alone.
const mixed = [...condos, { id: "z", address: "59 Dupont Street, Suite 1001, Toronto" }];
assert.equal(vhtDeclarationGroups(mixed).length, 3);
assert.deepEqual(undeclaredFor([{ ...condos[0], vht_declared_year: 2026 }, { ...condos[1], vht_declared_year: 2026 }, mixed[2]], 2026).map((p) => p.id), ["z"]);
console.log("PASS test-s881i-vht-rolls");
