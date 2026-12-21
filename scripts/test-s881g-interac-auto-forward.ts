// S881g: a Gmail auto-forward of an Interac notice is read when the forwarding
// mailbox is confirmed. Run: npx tsx scripts/test-s881g-interac-auto-forward.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { autoForwardSender, interacAuthPasses, isInteracSender, isTrustedInteracAutoForward } from "../lib/email-ingest";
import { parseInboundAuthResults } from "../lib/portal-senders";

const list = ["landlord@gmail.com"];
assert.equal(autoForwardSender("landlord@gmail.com u-abc123@in.vacantless.com"), "landlord@gmail.com");
assert.equal(autoForwardSender("  Landlord@Gmail.com,u-abc@in.vacantless.com"), "landlord@gmail.com");
assert.equal(autoForwardSender(""), null);
assert.equal(autoForwardSender(null), null);
assert.equal(autoForwardSender("not an address"), null);

assert.equal(isInteracSender("notify@payments.interac.ca"), true);
assert.equal(isInteracSender("catch@payments.interac.ca"), true);
assert.equal(isInteracSender("someone@interac.ca"), true);
assert.equal(isInteracSender("notify@payments.interac.ca.evil.com"), false);
assert.equal(isInteracSender("notify@notinterac.ca"), false);
assert.equal(isInteracSender("landlord@gmail.com"), false);

const fwd = "landlord@gmail.com u-abc123@in.vacantless.com";
assert.equal(isTrustedInteracAutoForward("notify@payments.interac.ca", fwd, list), true);
// The forwarding mailbox must be one the landlord confirmed.
assert.equal(isTrustedInteracAutoForward("notify@payments.interac.ca", "stranger@gmail.com u-abc123@in.vacantless.com", list), false);
assert.equal(isTrustedInteracAutoForward("notify@payments.interac.ca", fwd, []), false);
// Only the bank's own notice rides this path; any other sender still needs to be on the list itself.
assert.equal(isTrustedInteracAutoForward("stranger@example.com", fwd, list), false);
// No forwarding header: not an auto-forward.
assert.equal(isTrustedInteracAutoForward("notify@payments.interac.ca", "", list), false);

const route = readFileSync("app/api/inbound/asset/route.ts", "utf8");
assert.match(route, /process\.env\.INTERAC_AUTO_FORWARD === "on" &&\s*orgId != null &&\s*isTrustedInteracAutoForward\(from, xForwardedFor, allowlist\) &&[\s\S]{0,120}interacAuthPasses\(parseInboundAuthResults\(authHeaders\)\)/, "off unless switched on, and only with proof");

// S881t: the From line is not proof. A DMARC pass for interac.ca, or Interac's own DKIM passing, is.
const v = (h: string) => parseInboundAuthResults({ "Authentication-Results": h });
assert.equal(interacAuthPasses(v("mx.example; dkim=pass header.d=payments.interac.ca; spf=fail smtp.mailfrom=gmail.com; dmarc=pass header.from=payments.interac.ca")), true);
assert.equal(interacAuthPasses(v("mx.example; dkim=pass header.d=payments.interac.ca; spf=softfail; dmarc=fail header.from=payments.interac.ca")), true, "DKIM survives a forward");
assert.equal(interacAuthPasses(v("mx.example; dkim=pass header.d=evil.com; spf=pass smtp.mailfrom=evil.com; dmarc=fail header.from=payments.interac.ca")), false, "someone else's signature is not Interac's");
assert.equal(interacAuthPasses(v("mx.example; dkim=none; spf=pass smtp.mailfrom=interac.ca; dmarc=none")), false, "SPF alone is never enough");
assert.equal(interacAuthPasses(v("mx.example; dkim=pass header.d=interac.ca.evil.com; dmarc=pass header.from=interac.ca.evil.com")), false);
assert.equal(interacAuthPasses(v("")), false, "no verdict, no trust");
assert.match(route, /if \(bodyTrusted \|\| autoForwardTrusted\) \{/);
// The attachment path is untouched: it still decides on the From alone.
assert.match(route, /const decision = decideIngest\(\{[\s\S]*?from,\s*allowlist,/);
console.log("PASS test-s881g-interac-auto-forward");
