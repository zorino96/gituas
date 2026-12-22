// The shop playbook is off unless PLAYBOOK_ENABLED=1. Env is read at call time.
import type { PlanName } from "@/lib/shop/plans";

export function playbookEnabled(): boolean {
  return process.env.PLAYBOOK_ENABLED === "1";
}

type CadenceKey = "FREE" | "BASIC" | "PRO" | "MAX";

const DEFAULT_DAYS: Record<CadenceKey, number> = { FREE: 7, BASIC: 7, PRO: 1, MAX: 1 };

const PLAN_KEY: Record<PlanName, CadenceKey> = {
  FREE: "FREE",
  MERCHANT: "BASIC",
  BASIC: "BASIC",
  PRO: "PRO",
  MAX: "MAX",
  UNLIMITED: "MAX",
};

/** How many days between two builds of a shop's playbook on this plan. */
export function cadenceDays(planName: PlanName): number {
  const key = PLAN_KEY[planName] ?? "FREE";
  const n = Number(process.env[`PLAYBOOK_DAYS_${key}`]);
  return Number.isInteger(n) && n >= 1 && n <= 365 ? n : DEFAULT_DAYS[key];
}
