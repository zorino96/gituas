// Real proof for the public site: a demo video, customer quotes, true numbers. Everything stays EMPTY until the owner
// sends real data (with written permission for quotes and a date for numbers). A made-up number or quote is worse than none:
// the components in proof-views.tsx render nothing while a list is empty or a required field is blank.

import type { SiteLang } from "./langs";

export type DemoVideo = { src?: string; poster?: string; captions?: Partial<Record<SiteLang, string>> };

export type Testimonial = {
  quote: Record<SiteLang, string>;
  name: string;
  role: string;
  business?: string;
  avatar?: string;
  /** Must be true: the person agreed in writing to be quoted. */
  permission: true;
};

export type TrustMetric = { id: string; value: string; label: Record<SiteLang, string>; asOf: string };

export type CaseStudy = {
  id: string;
  title: Record<SiteLang, string>;
  summary: Record<SiteLang, string>;
  business: string;
  asOf: string;
  permission: true;
};

export const DEMO_VIDEO: DemoVideo = {};

export const TESTIMONIALS: Testimonial[] = [];

export const TRUST_METRICS: TrustMetric[] = [];

export const CASE_STUDIES: CaseStudy[] = [];
