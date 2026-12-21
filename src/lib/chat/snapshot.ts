// The account as the model sees it at the start of a turn: the section names as the person sees them, the settings and counts
// (no buyer's name, message or phone: that is what the read tools are for), and which features this deployment has.

import { loadConnections } from "@/app/app/data";
import { adVideoEnabled } from "@/lib/advideo/enabled";
import { imageEnabled } from "@/lib/ai/image";
import { opusAvailable } from "@/lib/ai/models";
import { loadAssistantState } from "@/lib/assistant/state";
import { maxPlanOpen } from "@/lib/billing/prices";
import type { Actor } from "./confirm";
import type { Snapshot } from "./loop";

import { telegramEnabledFor } from "@/lib/telegram/flag";
import { uiNamesFor } from "./ui-names";

export async function snapshotFor(actor: Actor): Promise<Snapshot> {

  const conns = await loadConnections(actor.tenantId);
  const state = await loadAssistantState(actor.tenantId, {
    facebook: { connected: !!conns.META_FACEBOOK.connected, name: conns.META_FACEBOOK.name },
    instagram: { connected: !!conns.META_INSTAGRAM.connected, name: conns.META_INSTAGRAM.name },
    tiktok: { connected: !!conns.TIKTOK.connected },
    youtube: { connected: !!conns.YOUTUBE.connected },
  });
  const video = adVideoEnabled();
  const telegram = telegramEnabledFor(actor.tenantId);
  const uiNames = uiNamesFor(actor.lang, { telegram });
  const hasMax = state.activePlan === "MAX";
  return { state, uiNames, features: { max: opusAvailable() && (maxPlanOpen() || hasMax), video, pictures: imageEnabled(), ...(telegram ? { telegram } : {}) } };
}
