import { limitsOf } from "@/lib/shop/tenant-plans";
import { rendersLeft } from "./render-spend";
import { IMAGE_SLOTS, slotsUsed } from "./slots";

/**
 * How many AI pictures a workspace has left this month (for the composer's hint). There is no per-day count. On a paid AI plan there
 * is no monthly count either (`byCredit`): `month` is about how many the AI credit still pays for, and `used` how many were made.
 */
export async function imagesLeft(tenantId: string): Promise<{ month: number; used?: number; byCredit?: true }> {
  const [limits, used] = await Promise.all([limitsOf(tenantId), slotsUsed(tenantId, IMAGE_SLOTS)]);
  const month = Math.max(0, limits.images - used.month);
  if (!limits.byCredit) return { month };
  const credit = await rendersLeft(tenantId, "image");
  // A failed read like any other, never a number from the runaway stop (as workspaceVideos in src/lib/advideo/limits.ts).
  if (credit === null) throw new Error("the AI credit could not be read");
  return { month: Math.min(month, credit), used: used.month, byCredit: true };
}
