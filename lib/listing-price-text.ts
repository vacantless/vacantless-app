// S847b: the rent in the ad text follows the rent box. 251 Manitoba Suite 124
// (2026-11-28): the rent went from $3,150 to $3,000 and the description still
// said "Asking $3,150 per month"; nothing warned, so the robot would have
// posted a $3,000 ad that says $3,150. Pure, no I/O.

function wholeDollars(cents: number): number | null {
  if (!Number.isFinite(cents) || cents <= 0 || cents % 100 !== 0) return null;
  return cents / 100;
}

function withCommas(n: number): string {
  return n.toLocaleString("en-CA");
}

/** "$3,150", "$3150", "$3,150.00" for that amount (not "$3,1500"). */
function amountPattern(dollars: number): RegExp {
  const plain = String(dollars);
  const comma = withCommas(dollars).replace(/,/g, ",");
  const alts = Array.from(new Set([comma, plain])).map((a) => a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`\\$\\s?(${alts.join("|")})(\\.00)?(?![\\d,]*\\d)`, "g");
}

/**
 * On a rent change, swap the old rent for the new one wherever the text
 * names the old amount with a dollar sign. Keeps the style (comma or not).
 */
export function syncPriceInText(
  text: string | null,
  oldCents: number | null,
  newCents: number | null,
): { text: string | null; replaced: number } {
  if (!text || oldCents == null || newCents == null || oldCents === newCents) return { text, replaced: 0 };
  const oldD = wholeDollars(oldCents);
  const newD = wholeDollars(newCents);
  if (oldD == null || newD == null) return { text, replaced: 0 };
  let replaced = 0;
  const next = text.replace(amountPattern(oldD), (_m, num: string, cents: string | undefined) => {
    replaced++;
    const styled = num.includes(",") ? withCommas(newD) : String(newD);
    return `$${styled}${cents ?? ""}`;
  });
  return { text: next, replaced };
}

const RENT_WORDS = /(per month|\/\s?mo\b|\/\s?month|a month|monthly|asking|rent\b|rent is|rents for)/i;

/**
 * Dollar amounts the text gives as the rent that differ from the rent box.
 * Only amounts in a sentence with a rent word ("per month", "asking", "/mo"),
 * and only amounts that look like a monthly rent ($300 to $30,000), so a
 * deposit or a parking fee in its own sentence is not flagged.
 */
export function priceTextMismatches(text: string | null, rentCents: number | null): string[] {
  if (!text || rentCents == null) return [];
  const rent = rentCents / 100;
  const out: string[] = [];
  for (const sentence of text.split(/(?<=[.!?])\s+|\n+/)) {
    if (!RENT_WORDS.test(sentence)) continue;
    if (/deposit|parking|storage|locker|utilit|hydro|fee/i.test(sentence)) continue;
    for (const m of sentence.matchAll(/\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{2})?/g)) {
      const n = Number(m[1].replace(/,/g, ""));
      if (n < 300 || n > 30000) continue;
      if (Math.abs(n - rent) < 0.5) continue;
      const shown = `$${withCommas(n)}`;
      if (!out.includes(shown)) out.push(shown);
    }
  }
  return out;
}

/** The one-tap fix: every flagged amount becomes the rent. */
export function fixPriceText(text: string, rentCents: number): string {
  const rentD = wholeDollars(rentCents) ?? Math.round(rentCents / 100);
  let next = text;
  for (const shown of priceTextMismatches(text, rentCents)) {
    const n = Number(shown.replace(/[$,]/g, ""));
    next = syncPriceInText(next, n * 100, rentD * 100).text ?? next;
  }
  return next;
}
