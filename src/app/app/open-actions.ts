"use server";

import { redirect } from "next/navigation";

import { auth } from "@/auth";
import { ensureShop } from "@/lib/shop/ensure-shop";
import { rememberWorkspace } from "./data";

/**
 * Give an account that so far only has newsroom desks a Gituas workspace (one
 * per person) and open it — so signing in to Gituas with the same Gmail
 * works instead of bouncing to the newsroom. An unclaimed sign-up placeholder
 * becomes the workspace; an existing one is simply reopened.
 */
export async function openGituasAction(): Promise<void> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) redirect("/login?next=/app");

  const shopId = await ensureShop(userId);
  await rememberWorkspace(shopId);
  redirect("/app");
}
