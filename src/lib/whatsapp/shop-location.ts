// The shop pin as a WhatsApp location message: the buyer taps it and opens the map at the shop.
// Pure helpers (no database, no network). Send: { type: "location", location: { latitude, longitude, name?, address? } }
// (latitude and longitude are decimal strings). Free-form, so it goes out inside the buyer's 24-hour window only.
// Docs: https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/location-messages

export const MAX_SHOP_PLACE = 100;
const MAX_NAME = 200;

export interface ShopPin {
  lat: number;
  lng: number;
  /** The name shown on the pin, or null. */
  place: string | null;
}

const NUM = "(-?\\d{1,3}(?:\\.\\d+)?)";
// Google Maps place links carry the place itself in !3d<lat>!4d<lng>; the @lat,lng part is only the map view.
const PLACE_RE = new RegExp(`!3d${NUM}!4d${NUM}`);
const AT_RE = new RegExp(`@${NUM},${NUM}`);
const QUERY_RE = new RegExp(`[?&](?:q|ll|query|center)=${NUM},${NUM}(?:[&#]|$)`);
const PAIR_RE = new RegExp(`^\\s*${NUM}\\s*[,\\s]\\s*${NUM}\\s*$`);

function pair(m: RegExpMatchArray | null): { lat: number; lng: number } | null {
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

/**
 * The coordinates from what the owner pastes: "36.19, 44.01", "36.19 44.01", a full Google Maps link (a place or a
 * ?q= / ?ll= link). Short links (maps.app.goo.gl) carry no coordinates and return null, as does anything else.
 */
export function parseShopPin(input: string): { lat: number; lng: number } | null {
  const text = (input ?? "").trim();
  if (!text) return null;
  let decoded = text;
  try {
    decoded = decodeURIComponent(text);
  } catch {
    decoded = text;
  }
  return pair(decoded.match(PLACE_RE)) ?? pair(decoded.match(QUERY_RE)) ?? pair(decoded.match(AT_RE)) ?? pair(decoded.match(PAIR_RE));
}

/** The place name as stored: trimmed, cut to MAX_SHOP_PLACE characters, null when empty. */
export function cleanShopPlace(input: string | null | undefined): string | null {
  const s = Array.from((input ?? "").replace(/\s+/g, " ").trim()).slice(0, MAX_SHOP_PLACE).join("").trim();
  return s || null;
}

/** The Cloud API body of the shop pin (type and location; the caller adds the recipient). */
export function shopLocationBody(pin: ShopPin): Record<string, unknown> {
  const name = pin.place ? Array.from(pin.place).slice(0, MAX_NAME).join("") : "";
  return {
    type: "location",
    location: {
      latitude: pin.lat.toFixed(6),
      longitude: pin.lng.toFixed(6),
      ...(name ? { name } : {}),
    },
  };
}
