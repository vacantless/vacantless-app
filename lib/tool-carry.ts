// S879a (Fable plan item 6, SPEC-S878-FORMS-CAPTURE item 5): a stranger who
// filled a free form presses "Start free" and lands on a new tenancy already
// filled from that form. Privacy first: the carry lives only in the person's
// own browser (localStorage, one key, 24 hours), is written only when they
// press "Start free", and is cleared once the tenancy form is sent. Nothing
// from the form reaches our server until they save the tenancy in their own
// account. tool_contacts stays dates-only and is not touched here.

export const CARRY_KEY = "vl_tool_carry";
export const CARRY_TTL_MS = 24 * 60 * 60 * 1000;

export type CarryTool = "n4" | "n8" | "n12" | "n1" | "lease";

export const CARRY_TOOL_LABEL: Record<CarryTool, string> = {
  n4: "N4",
  n8: "N8",
  n12: "N12",
  n1: "N1",
  lease: "standard lease",
};

export type ToolCarry = {
  v: 1;
  tool: CarryTool;
  savedAt: number;
  address: string;
  tenantNames: string[];
  rentCents: number | null;
  depositCents: number | null;
  startDate: string | null;
  endDate: string | null;
  /** The 12-month rent clock anchor (N1: move-in or last increase). */
  lastIncreaseDate: string | null;
  /** Date lines for the tenancy's notes, e.g. "N4 termination date: 2027-01-31". */
  dateLines: string[];
};

const MAX_TEXT = 200;
const MAX_TENANTS = 3; // the new-tenancy form has three tenant rows
const MAX_CENTS = 99_999_999;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

function text(v: unknown, max = MAX_TEXT): string {
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function isoOrNull(v: unknown): string | null {
  if (typeof v !== "string" || !ISO.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? null : v;
}

function centsOrNull(v: unknown): number | null {
  return typeof v === "number" && Number.isInteger(v) && v > 0 && v <= MAX_CENTS ? v : null;
}

function names(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.map((n) => text(n, 120)).filter(Boolean).slice(0, MAX_TENANTS);
}

function lines(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.map((l) => text(l, 160)).filter(Boolean).slice(0, 4);
}

function base(tool: CarryTool, now: number): ToolCarry {
  return {
    v: 1,
    tool,
    savedAt: now,
    address: "",
    tenantNames: [],
    rentCents: null,
    depositCents: null,
    startDate: null,
    endDate: null,
    lastIncreaseDate: null,
    dateLines: [],
  };
}

type Common = { address: string; tenantNames: string[]; rentCents: number };

export function carryFromN4(
  input: Common & { serviceDate: string },
  result: { terminationDate: string } | null,
  now: number,
): ToolCarry {
  return clean({
    ...base("n4", now),
    address: input.address,
    tenantNames: input.tenantNames,
    rentCents: input.rentCents,
    dateLines: [
      `N4 given on: ${input.serviceDate}`,
      result ? `N4 termination date: ${result.terminationDate}` : "",
    ],
  });
}

export function carryFromN8(
  input: Common & { serviceDate: string; fixedTermEnd: string | null },
  result: { terminationDate: string } | null,
  now: number,
): ToolCarry {
  return clean({
    ...base("n8", now),
    address: input.address,
    tenantNames: input.tenantNames,
    rentCents: input.rentCents,
    endDate: input.fixedTermEnd,
    dateLines: [
      `N8 given on: ${input.serviceDate}`,
      result ? `N8 termination date: ${result.terminationDate}` : "",
    ],
  });
}

export function carryFromN12(
  input: Common & { serviceDate: string; fixedTermEnd: string | null },
  result: { terminationDate: string; compensationRequired: boolean } | null,
  now: number,
): ToolCarry {
  return clean({
    ...base("n12", now),
    address: input.address,
    tenantNames: input.tenantNames,
    rentCents: input.rentCents,
    endDate: input.fixedTermEnd,
    dateLines: [
      `N12 given on: ${input.serviceDate}`,
      result ? `N12 termination date: ${result.terminationDate}` : "",
      result?.compensationRequired ? "N12: one month's rent compensation is owed by the termination date" : "",
    ],
  });
}

export function carryFromN1(
  input: Common & { baseDate: string },
  result: { serveByDate: string; effectiveDate: string; newRentCents: number | null } | null,
  now: number,
): ToolCarry {
  const newRent = result?.newRentCents ? ` ($${(result.newRentCents / 100).toFixed(2)})` : "";
  return clean({
    ...base("n1", now),
    address: input.address,
    tenantNames: input.tenantNames,
    rentCents: input.rentCents,
    // The tool's base date is the move-in or the last increase; either way it
    // is what the 12-month clock counts from, so it is the clock anchor.
    lastIncreaseDate: input.baseDate,
    dateLines: [
      result ? `N1 serve by: ${result.serveByDate}` : "",
      result ? `N1 new rent starts: ${result.effectiveDate}${newRent}` : "",
    ],
  });
}

/** Lease page: read from the plain form's fields at press time. */
export function carryFromLeaseFields(get: (name: string) => string, now: number): ToolCarry {
  return clean({
    ...base("lease", now),
    address: get("address"),
    tenantNames: ["tenant1", "tenant2", "tenant3", "tenant4"].map(get),
    rentCents: dollarsToCents(get("rent")),
    depositCents: dollarsToCents(get("deposit")),
    startDate: get("start_date"),
    endDate: get("term") === "monthly" ? null : get("end_date"),
    dateLines: [],
  });
}

export function dollarsToCents(raw: string): number | null {
  const v = (raw ?? "").replace(/[$,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(v)) return null;
  return centsOrNull(Math.round(Number(v) * 100));
}

/** Validate and trim anything, including what comes back out of storage. */
export function clean(raw: Omit<Partial<ToolCarry>, "tool"> & { tool?: unknown }): ToolCarry {
  const tool = (Object.keys(CARRY_TOOL_LABEL) as CarryTool[]).includes(raw.tool as CarryTool)
    ? (raw.tool as CarryTool)
    : "lease";
  const start = isoOrNull(raw.startDate);
  let end = isoOrNull(raw.endDate);
  if (start && end && end <= start) end = null;
  return {
    v: 1,
    tool,
    savedAt: typeof raw.savedAt === "number" && Number.isFinite(raw.savedAt) ? raw.savedAt : 0,
    address: text(raw.address),
    tenantNames: names(raw.tenantNames),
    rentCents: centsOrNull(raw.rentCents),
    depositCents: centsOrNull(raw.depositCents),
    startDate: start,
    endDate: end,
    lastIncreaseDate: isoOrNull(raw.lastIncreaseDate),
    dateLines: lines(raw.dateLines),
  };
}

export function serializeCarry(c: ToolCarry): string {
  return JSON.stringify(c);
}

// S879b: the free forms are on www.vacantless.com and sign-up moves to
// app.vacantless.com, and a browser keeps storage apart per address. So the
// carry rides in the link's # part: browsers keep it across the redirect, and
// it is never sent to a server, written to logs or passed on as a referrer.
// The app stores it on arrival and removes it from the address bar.
export const CARRY_HASH = "vlcarry=";

function toBase64Url(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(s: string): string | null {
  if (!/^[A-Za-z0-9_-]{1,12000}$/.test(s)) return null;
  try {
    const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(bin, (ch) => ch.charCodeAt(0)));
  } catch {
    return null;
  }
}

export const CARRY_HASH_SESSION_KEY = "vl_carry_hash";

/** Runs inline at the top of <body>, before the Google and Meta tags or the
 *  app load, so they never see the # part: it moves to sessionStorage and the
 *  address bar loses it. Plain ES5, no names from the form in it. */
export const CARRY_HASH_INLINE =
  '(function(){try{var h=location.hash;if(h.indexOf("#' +
  "vlcarry=" +
  '")===0){sessionStorage.setItem("' +
  "vl_carry_hash" +
  '",h.slice(1));history.replaceState(history.state,"",location.pathname+location.search)}}catch(e){}})();';

/** The sign-up link with the carry in its # part (any old # is replaced). */
export function hrefWithCarry(href: string, c: ToolCarry): string {
  return `${href.split("#")[0]}#${CARRY_HASH}${toBase64Url(serializeCarry(c))}`;
}

/** Reads location.hash; null unless it is a fresh, valid carry. */
export function carryFromHash(hash: string, now: number): ToolCarry | null {
  const h = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!h.startsWith(CARRY_HASH)) return null;
  return parseCarry(fromBase64Url(h.slice(CARRY_HASH.length)), now);
}

/** null when missing, broken, from the future or older than 24 hours. */
export function parseCarry(raw: string | null | undefined, now: number): ToolCarry | null {
  if (!raw || raw.length > 8000) return null;
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!obj || typeof obj !== "object" || (obj as { v?: unknown }).v !== 1) return null;
  const c = clean(obj as Partial<ToolCarry>);
  if (c.savedAt <= 0 || c.savedAt > now + 60_000 || now - c.savedAt > CARRY_TTL_MS) return null;
  return c;
}

/** Text for the tenancy's notes box: where it came from and the form's dates. */
export function carryNotes(c: ToolCarry): string {
  const head = `Started from the free ${CARRY_TOOL_LABEL[c.tool]} form on vacantless.com.`;
  return [head, ...c.dateLines].join("\n");
}

/** The last-increase date may only be kept if it is a real past or today date. */
export function lastIncreaseForSave(raw: string | null | undefined, today: string): string | null {
  const v = isoOrNull((raw ?? "").trim());
  return v && v <= today ? v : null;
}
