import { limitsOf } from "@/lib/shop/tenant-plans";
import { IMAGE_SLOTS, slotsUsed } from "./slots";

/** How many AI pictures a workspace has left this month (for the composer's hint). There is no per-day count. */
export async function imagesLeft(tenantId: string): Promise<{ month: number }> {
  const [limits, used] = await Promise.all([limitsOf(tenantId), slotsUsed(tenantId, IMAGE_SLOTS)]);
  return { month: Math.max(0, limits.images - used.month) };
}
