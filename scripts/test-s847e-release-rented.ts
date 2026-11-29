// S847e: npx tsx scripts/test-s847e-release-rented.ts
// A release on a rented rental sends the rented email, not "unconfirmed".
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { releaseSaysRented } from "../lib/showing-cancel";

assert.equal(releaseSaysRented("leased"), true, "Unit 9 on Nov 27");
assert.equal(releaseSaysRented("available"), false);
assert.equal(releaseSaysRented("paused"), false);
assert.equal(releaseSaysRented(null), false);

const rel = readFileSync("lib/showing-release.ts", "utf8");
const i = rel.indexOf("export async function releaseUnconfirmedShowing");
const body = rel.slice(i, rel.indexOf("export type CancelShowingByTeamResult"));
assert.match(body, /property:properties\(id, address, status\)/, "reads the rental's status");
const branch = body.indexOf("releaseSaysRented(");
assert.ok(branch > 0, "branches on a rented rental");
assert.ok(branch < body.indexOf('.update({ outcome: "cancelled" })'), "before the plain release cancels it");
assert.ok(branch < body.indexOf("sendShowingAutoReleased("), "before the unconfirmed email");
assert.match(body.slice(branch, branch + 600), /reason: "unit_rented"[\s\S]*suggestOthers: true/, "rented cancel with open units");

const ops = readFileSync("app/dashboard/showings/actions.ts", "utf8");
assert.match(ops, /actor: actorLabel\(user\),\n  \}\);\n  if \(!result\.released\) return;/, "the operator release names who did it");
console.log("ok s847e release on a rented rental");
