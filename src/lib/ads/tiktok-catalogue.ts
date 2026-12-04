// The values TikTok's Promote flow actually offers. The model may only choose
// from these lists, so it cannot invent an interest the owner will never find in
// the app. `label` is what the owner reads in TikTok's own UI; `apiId` is unused
// in stage 1 and exists for the Marketing API in stage 2 (real ids come from tool/region and tool/interest_category).

export interface CatalogueItem {
  label: string;
  apiId?: string;
}

export const LOCATIONS: CatalogueItem[] = [
  { label: "Iraq" },
  { label: "Erbil" },
  { label: "Sulaymaniyah" },
  { label: "Duhok" },
  { label: "Halabja" },
  { label: "Kirkuk" },
  { label: "Baghdad" },
  { label: "Basra" },
  { label: "Mosul" },
  { label: "Najaf" },
  { label: "Karbala" },
];

export const AGE_BANDS: CatalogueItem[] = [
  { label: "18-24" },
  { label: "25-34" },
  { label: "35-44" },
  { label: "45-54" },
  { label: "55+" },
];

export const GENDERS: CatalogueItem[] = [
  { label: "All" },
  { label: "Female" },
  { label: "Male" },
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
  { label: "Reach" },
  { label: "Traffic" },
  { label: "Video views" },
  { label: "Community interaction" },
];

export const DEFAULTS = {
  days: 7,
} as const;

export const labelsOf = (items: CatalogueItem[]): string[] => items.map((i) => i.label);
