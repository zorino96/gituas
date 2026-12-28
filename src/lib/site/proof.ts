// Real proof for the public site: a demo video, customer quotes, true numbers. Everything stays EMPTY until the owner
// sends real data (with written permission for quotes and a date for numbers). A made-up number or quote is worse than none:
// the components in proof-views.tsx render nothing while a list is empty or a required field is blank.

import type { PartialLang, PublicLang, SiteLang } from "./langs";

/** A text in the three full languages; Spanish and Portuguese may be left out, and the piece is then not shown there. */
export type ProofText = Record<SiteLang, string> & Partial<Record<PartialLang, string>>;

export type DemoVideo = { src?: string; poster?: string; captions?: Partial<Record<PublicLang, string>> };

export type Testimonial = {
  quote: ProofText;
  name: string;
  role: string;
  business?: string;
  avatar?: string;
  /** Must be true: the person agreed in writing to be quoted. */
  permission: true;
};

export type TrustMetric = { id: string; value: string; label: ProofText; asOf: string };

export type CaseStudy = {
  id: string;
  title: ProofText;
  summary: ProofText;
  business: string;
  asOf: string;
  permission: true;
};

export const DEMO_VIDEO: DemoVideo = {};

export const TESTIMONIALS: Testimonial[] = [];

export const TRUST_METRICS: TrustMetric[] = [];

export const CASE_STUDIES: CaseStudy[] = [];
