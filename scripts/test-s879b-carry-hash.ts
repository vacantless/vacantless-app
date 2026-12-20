// S879b: the carry crosses www.vacantless.com -> app.vacantless.com in the
// link's # part, and leaves the address bar before any tag can read it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CARRY_HASH,
  CARRY_HASH_INLINE,
  CARRY_HASH_SESSION_KEY,
  CARRY_TTL_MS,
  carryFromHash,
  carryFromN4,
  hrefWithCarry,
} from "../lib/tool-carry";

const NOW = Date.UTC(2026, 11, 20, 15, 0, 0);
const c = carryFromN4(
  { address: "Unité 2, 12 rue Saint-Denis, Montréal", tenantNames: ["Zoë O'Brien"], rentCents: 210000, serviceDate: "2026-12-20" },
  { terminationDate: "2027-01-04" },
  NOW,
);

// Round trip, accents included; the query stays, an old # is replaced.
const href = hrefWithCarry("/signup?utm_campaign=n4#old", c);
assert.ok(href.startsWith("/signup?utm_campaign=n4#vlcarry="));
assert.ok(!href.includes("#old"));
assert.match(href.split("#")[1].slice(CARRY_HASH.length), /^[A-Za-z0-9_-]+$/, "URL-safe");
assert.deepEqual(carryFromHash("#" + href.split("#")[1], NOW + 5000), c);
assert.deepEqual(carryFromHash(href.split("#")[1], NOW + 5000), c, "with or without the #");
// The query part carries nothing from the form.
assert.ok(!href.split("#")[0].includes("Zo"));

// Refused: stale, other hashes, junk.
assert.equal(carryFromHash("#" + href.split("#")[1], NOW + CARRY_TTL_MS + 1), null);
assert.equal(carryFromHash("#section-2", NOW), null);
assert.equal(carryFromHash("#vlcarry=", NOW), null);
assert.equal(carryFromHash("#vlcarry=!!!", NOW), null);
assert.equal(carryFromHash("#vlcarry=" + "A".repeat(20000), NOW), null);
assert.equal(carryFromHash("#vlcarry=" + Buffer.from('{"v":1,"tool":"n4"}').toString("base64url"), NOW), null, "no savedAt");

// The inline script, run against a fake page: moves the # to sessionStorage
// and clears the address bar; leaves any other # alone.
function runInline(hash: string) {
  const store = new Map<string, string>();
  let replaced: string | null = null;
  const location = { hash, pathname: "/signup", search: "?utm_campaign=n4" };
  const fn = new Function("location", "sessionStorage", "history", CARRY_HASH_INLINE);
  fn(
    location,
    { setItem: (k: string, v: string) => store.set(k, v) },
    { state: null, replaceState: (_s: unknown, _t: string, url: string) => { replaced = url; } },
  );
  return { store, replaced };
}
const hit = runInline("#" + href.split("#")[1]);
assert.equal(hit.replaced, "/signup?utm_campaign=n4");
assert.equal(hit.store.get(CARRY_HASH_SESSION_KEY), href.split("#")[1]);
assert.deepEqual(carryFromHash(hit.store.get(CARRY_HASH_SESSION_KEY)!, NOW + 1), c);
const miss = runInline("#faq");
assert.equal(miss.replaced, null);
assert.equal(miss.store.size, 0);
assert.ok(CARRY_HASH_INLINE.includes(`"#${CARRY_HASH}"`), "inline uses the same marker");
assert.ok(CARRY_HASH_INLINE.includes(`"${CARRY_HASH_SESSION_KEY}"`), "inline uses the same key");

// Wiring: the inline script is the first thing in <body>, before the tags.
const layout = readFileSync("app/layout.tsx", "utf8");
const body = layout.indexOf('<body className="min-h-screen">');
const inline = layout.indexOf("__html: CARRY_HASH_INLINE");
assert.ok(body > 0 && inline > body && inline < layout.indexOf("{children}"));
assert.ok(inline < layout.indexOf("<MarketingTags"));
assert.match(layout, /<CarryHashCatcher \/>/);
const store = readFileSync("components/tool-carry-store.ts", "utf8");
assert.match(store, /e\.metaKey \|\| e\.ctrlKey/, "cmd-click keeps its normal behaviour");
assert.match(store, /removeItem\(CARRY_HASH_SESSION_KEY\)/);
assert.match(readFileSync("components/tool-done.tsx", "utf8"), /startWithCarry\(e, signupHref, carry\)/);
assert.match(readFileSync("components/lease-carry-link.tsx", "utf8"), /startWithCarry\(e, href, c\)/);
console.log("PASS test-s879b-carry-hash");
