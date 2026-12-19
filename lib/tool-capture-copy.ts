// S878d: the words and the date shape for "Email me the dates", with no
// server-only imports, so the browser component can use them
// (components/tool-capture.tsx). The logic is in lib/tool-capture.ts.

export const TOOL_SENDER = { name: "Vacantless", email: "hello@vacantless.com" } as const;
export const MAILING_ADDRESS = "506 Manning Avenue, Toronto, ON M6G 2V7";
export const SITE = "https://www.vacantless.com";

export const CAPTURE_HEADING = "Want the key date by email?";
export const CAPTURE_LINE =
  "We send one email now with your dates, and one reminder on the day that matters. Nothing from your form is saved except the dates.";
/** Shown next to the unticked box, and stored with the consent as proof. */
export const TIPS_CONSENT_WORDING =
  "Also send me short tips for Ontario landlords and news about Vacantless. I can unsubscribe at any time.";
export const CAPTURE_BUTTON = "Email me the dates";
export const CAPTURE_FOOTNOTE = `Sent by Vacantless, ${MAILING_ADDRESS}. hello@vacantless.com`;

export type CaptureDates = { a: string; b?: string | null; flag?: boolean | null };

