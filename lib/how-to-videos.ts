// S726: the how-to videos in public/videos (see app/how-to/page.tsx).
export const HOW_TO_PATH = "/how-to";

export const HOW_TO_VIDEOS: { n: number; title: string; line: string; seconds: number }[] = [
  // S873 (REVIEW-S870): the ones shown, in the order a new landlord needs them. 13, 14 and 15
  // join 1+2, 3+12 and 5+8+6; the old numbers stay below, hidden, so old links still play.
  // S875i: 16 "Post your ad" (the helper on four sites) replaces retired 4, second in line.
  { n: 13, title: "Your first rental", line: "Add a rental: copy an old ad or start fresh, rent, photos and an AI draft. Then set weekly viewing times for all your rentals.", seconds: 92 },
  { n: 16, title: "Post your ad", line: "Get the free Chrome helper once, then it fills Marketplace, Kijiji, Rentals.ca and Zumper for you, photos included. You check each ad and press Post yourself.", seconds: 146 },
  { n: 14, title: "Answer a renter", line: "Draft a reply with your booking link, answer Marketplace chats from Quick replies, or screenshot a chat on your phone and tap Send to Vacantless.", seconds: 109 },
  { n: 15, title: "Run the viewing", line: "Showing agents and their one link, reminders, the unconfirmed-viewings box, one-tap nudges, new times, follow-ups, feedback and the application link.", seconds: 143 },
  { n: 11, title: "Application to offer", line: "Send the application, they sign it, add a co-applicant, check Landlord and Tenant Board orders for free, ask for a credit check, then send an offer each of them signs.", seconds: 130 },
  { n: 9, title: "Free Ontario forms", line: "The free Ontario tools: an N4 for unpaid rent, an N8 for late rent, an N12 for your own use, a rent increase with Form N1, and the Standard Lease.", seconds: 88 },
  { n: 10, title: "After you lease", line: "Start the tenancy from the renter, build the lease, fill the Ontario forms, collect rent, handle repairs and after-hours emergencies, rate your trades, inspections and rent receipts, a move-out date that relists the unit, the owner statement, and your T776 and accountant zip.", seconds: 179 },
  { n: 1, title: "Add a rental", line: "Copy an old ad or start fresh. Rent, photos and an AI draft.", seconds: 60 },
  { n: 2, title: "Set viewing times", line: "Weekly windows for all your rentals, days per building, and what renters see.", seconds: 38 },
  { n: 3, title: "Answer an inquiry", line: "Draft a reply with your booking link, or answer Marketplace chats from Quick replies: tap what they asked, copy, and the renter is saved.", seconds: 72 },
  { n: 4, title: "Post to rental sites", line: "Connect your sites once, and get renter emails from them on the same page. Then your rental goes out: your Facebook Page, Marketplace in one click, and one rental to Kijiji, Rentals.ca and Zumper. Change a rental and Marketplace updates in one click. Ads come down when it rents.", seconds: 93 },
  { n: 5, title: "Showing agents", line: "Add the people who run viewings and let new bookings go to them.", seconds: 25 },
  { n: 6, title: "After the viewing", line: "Reminders, the unconfirmed-viewings box, one-tap nudges, group viewings, new times, calendar links, follow-ups, feedback and the application link.", seconds: 86 },
  { n: 7, title: "Little things that save you time", line: "Texts from your own number, a daily email, and warnings before things slip.", seconds: 39 },
  { n: 8, title: "Your agent's phone", line: "The agent's one link: call the renter, confirm, hand a viewing back, mark how it went.", seconds: 43 },
  { n: 12, title: "From your phone", line: "Screenshot a Marketplace chat, tap Share, then Send to Vacantless. The renter is saved and your reply is copied, ready to paste.", seconds: 42 },
];

// S870c (REVIEW-S870): video 4 shows robot posting ("every rental posts
// itself"), which no new account can get since 2026-12-07. Hidden from every
// list. S875i: re-shot as 16 "Post your ad" (helper on the Store), which takes its place.
// The mp4 stays in public/videos; nothing links to it.
// S873: 1, 2, 3, 5, 6, 7, 8 and 12 live on inside 13, 14 and 15 (7 was a settings
// tour, folded into 15).
export const HOW_TO_RETIRED: ReadonlySet<number> = new Set([1, 2, 3, 4, 5, 6, 7, 8, 12]);
/** The videos people should see: every list and count reads this. */
export const HOW_TO_SHOWN = HOW_TO_VIDEOS.filter((v) => !HOW_TO_RETIRED.has(v.n));

// S729: the count in words, so headings never go stale when a video is added.
const COUNT_WORDS = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve"];
export const HOW_TO_COUNT_WORD = COUNT_WORDS[HOW_TO_SHOWN.length] ?? String(HOW_TO_SHOWN.length);

// S816: a version stamp per video (first 8 of the md5 of the mp4 then the jpg),
// so a re-shot video or poster can never come from a browser's old copy, and the
// help window can't show one video's poster over another. scripts/test-page-help
// fails if a file changes without its stamp: re-shoot, then update the stamp.
export const HOW_TO_FILE_VERSION: Record<number, string> = {
  1: "72bfee5d",
  2: "c75f7f46",
  3: "d1473f77",
  4: "74744e70",
  5: "5e766fae",
  6: "27db4a2d",
  7: "585f4ef1",
  8: "46b772aa",
  9: "760d88fd",
  10: "051e84d4",
  11: "8e6f3d08",
  12: "4bfe6faa",
  13: "b8b94fac",
  14: "61aa02bb",
  15: "6c1ce804",
  16: "c4190c1c",
};

export function howToVideoSrc(n: number): string {
  return `/videos/howto-${n}.mp4?v=${HOW_TO_FILE_VERSION[n] ?? "0"}`;
}
export function howToPosterSrc(n: number): string {
  return `/videos/howto-${n}.jpg?v=${HOW_TO_FILE_VERSION[n] ?? "0"}`;
}
