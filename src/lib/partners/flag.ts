// Partners (referral links and their dashboards) are off unless PARTNERS_ENABLED=1. Read at call time so tests and Railway env changes apply without reload.
export function partnersEnabled(): boolean {
  return process.env.PARTNERS_ENABLED === "1";
}
