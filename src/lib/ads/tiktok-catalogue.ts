// The values TikTok's Promote flow actually offers. The model may only choose
// from these lists, so it cannot invent an interest the owner will never find in
// the app. `label` is what the owner reads in TikTok's own UI; `apiId` is unused
// in stage 1 and exists for the Marketing API in stage 2: the enum for objectives, ages and genders; places and interests have no
// fixed id (their ids come from tool/region and tool/interest_category for each ad account, tiktok-targeting.ts).

export interface CatalogueItem {
  label: string;
  apiId?: string;
}

/**
 * TikTok offers Iraq only as a whole country: its region list for an Iraqi ad account holds no governorate and no city (read at every
 * level on 2026-12-27). A city offered here could never be found in Ads Manager.
 */
export const LOCATIONS: CatalogueItem[] = [{ label: "Iraq" }];

/** A saved plan's places as they can be set today: plans made before 2026-12-27 name Iraqi cities. Empty stays empty (a shop outside Iraq). */
export const planPlaces = (saved: string[]): string[] => (saved.length ? labelsOf(LOCATIONS) : []);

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
