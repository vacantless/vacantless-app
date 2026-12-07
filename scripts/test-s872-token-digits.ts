// S872: tokens with a digit in the name are filled; the viewing reminder says "no".
// Run: npx tsx scripts/test-s872-token-digits.ts
import { applyMessageTokens } from "../lib/tenant-comms";
import { NOTIFICATION_EVENTS, renderNotification } from "../lib/notifications";

let passed = 0;
let failed = 0;
const ok = (n: string, c: boolean) => (c ? passed++ : (failed++, console.error(`FAIL: ${n}`)));

ok("digit token filled", applyMessageTokens("a {{open_days_next_7}} b", { open_days_next_7: "0" }) === "a 0 b");
ok("unknown token kept", applyMessageTokens("{{nope_9}}", {}) === "{{nope_9}}");
const ev = NOTIFICATION_EVENTS.find((e) => e.key === "leasing.viewing_availability_reminder");
ok("event exists", !!ev);
if (ev) {
  const r = renderNotification(ev, null, { org_name: "Agile Real Estate Group", open_days_next_7: "0", viewing_times_url: "https://x" });
  ok("says no open viewing times", r.body.startsWith("Agile Real Estate Group has no open viewing times in the next 7 days, so renters cannot book a viewing right now."));
  ok("no raw token left", !/\{\{/.test(r.body + r.subject));
}
console.log(`s872 token digits: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
