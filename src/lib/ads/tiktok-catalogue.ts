// The values TikTok's Promote flow actually offers. The model may only choose
// from these lists, so it cannot invent an interest the owner will never find in
// the app. `label` is what the owner reads in TikTok's own UI; `apiId` is unused
// in stage 1 and exists for the Marketing API in stage 2: the enum for objectives, ages and genders; places and interests have no
// fixed id (their ids come from tool/region and tool/interest_category for each ad account, tiktok-targeting.ts), so places carry
// the other spellings TikTok may use for them (`aliases`) instead.

export interface CatalogueItem {
  label: string;
  apiId?: string;
  /** Other names the Marketing API may list the same place under (matched case-insensitively, in English). */
  aliases?: string[];
}

export const LOCATIONS: CatalogueItem[] = [
  { label: "Iraq" },
  { label: "Erbil", aliases: ["Arbil", "Hawler", "Erbil Governorate", "Arbil Governorate"] },
  { label: "Sulaymaniyah", aliases: ["Sulaimaniyah", "Sulaymaniya", "Sulaimani", "Slemani", "As Sulaymaniyah", "Sulaymaniyah Governorate"] },
  { label: "Duhok", aliases: ["Dohuk", "Dahuk", "Duhok Governorate", "Dohuk Governorate"] },
  { label: "Halabja", aliases: ["Halabja Governorate"] },
  { label: "Kirkuk", aliases: ["Kirkuk Governorate", "At Ta'mim", "Tamim"] },
  { label: "Baghdad", aliases: ["Baghdad Governorate"] },
  { label: "Basra", aliases: ["Basrah", "Al Basrah", "Basra Governorate"] },
  { label: "Mosul", aliases: ["Nineveh", "Ninawa", "Nineveh Governorate", "Ninawa Governorate"] },
  { label: "Najaf", aliases: ["An Najaf", "Najaf Governorate"] },
  { label: "Karbala", aliases: ["Karbala'", "Kerbala", "Karbala Governorate"] },
];

export const AGE_BANDS: CatalogueItem[] = [
  { label: "18-24", apiId: "AGE_18_24" },
  { label: "25-34", apiId: "AGE_25_34" },
  { label: "35-44", apiId: "AGE_35_44" },
  { label: "45-54", apiId: "AGE_45_54" },
  { label: "55+", apiId: "AGE_55_100" },
];

export const GENDERS: CatalogueItem[] = [
  { label: "All", apiId: "GENDER_UNLIMITED" },
  { label: "Female", apiId: "GENDER_FEMALE" },
  { label: "Male", apiId: "GENDER_MALE" },
];

// Only labels seen with our own eyes in the ad group's "Interests & behaviors"
// picker on the Gituas0608 account, 2026-08-05. The earlier list here was a
// plausible-looking guess, and a guessed label is worse than a short list: the
// brief tells the owner to pick it in TikTok, and a name TikTok does not have is
// a name they will hunt for and never find.
//
// This is the "recommended categories" subset TikTok surfaced for this account,
// not the whole taxonomy. Extend it by opening the same picker and reading the
// full tree - never by inventing what sounds right.
export const INTERESTS: CatalogueItem[] = [
  { label: "Apps" },
  { label: "Social" },
  { label: "Audio & Video Players" },
  { label: "Music" },
  { label: "News & Reading" },
  { label: "Photography" },
  { label: "Education" },
];

// Extra ad group levers that exist and are worth a brief mentioning. Spending
// power in particular matters for a shop selling something expensive.
export const SPENDING_POWER: CatalogueItem[] = [
  { label: "All" },
  { label: "High spending power" },
];

// Read out of TikTok Ads Manager's own campaign wizard on 2026-08-05, not from
// memory - the earlier guesses ("More video views") were the in-app Promote
// names, which are a different surface. `apiId` is the objective_type the
// Marketing API expects; unverified ones are left off rather than invented.
//
// The four Conversion objectives (TikTok native growth, App promotion, Lead
// generation, Sales) are deliberately absent: they need a pixel, an app, a lead
// form or a shop, and Gituas' merchants sell by direct message.
export const OBJECTIVES: CatalogueItem[] = [
  { label: "Reach", apiId: "REACH" },
  // TRAFFIC exists but needs a landing page: Gituas does not create it (stage 2 offers the other three), see tiktok-terms.ts.
  { label: "Traffic", apiId: "TRAFFIC" },
  { label: "Video views", apiId: "VIDEO_VIEWS" },
  { label: "Community interaction", apiId: "ENGAGEMENT" },
];

export const DEFAULTS = {
  days: 7,
} as const;

export const labelsOf = (items: CatalogueItem[]): string[] => items.map((i) => i.label);

/** The catalogue entry with this label (case-insensitive). */
export const itemOf = (items: CatalogueItem[], label: string): CatalogueItem | undefined => items.find((i) => i.label.toLowerCase() === label.trim().toLowerCase());
