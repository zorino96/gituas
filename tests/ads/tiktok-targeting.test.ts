import { describe, expect, it } from "vitest";

import { matchInterests, matchPlaces, parseInterests, parseRegions } from "@/lib/ads/tiktok-targeting";
import { cleanCode, parseCodeInfo, parseIdentities, pickIdentity } from "@/lib/ads/tiktok-identity";

const regions = parseRegions({
  region_info: [
    { location_id: "99237", name: "Iraq", level: "COUNTRY" },
    { location_id: "1001", name: "Arbil", parent_id: "99237", level: "PROVINCE" },
    { location_id: "1002", name: "Dahuk", parent_id: "99237", level: "PROVINCE" },
    { location_id: "1003", name: "Ninawa", parent_id: "99237", level: "PROVINCE" },
    { location_id: "5555", name: "Basra", parent_id: "77", level: "PROVINCE" },
    { location_id: "1004", name: "Al Basrah", parent_id: "99237", level: "PROVINCE" },
  ],
});

describe("tiktok places", () => {
  it("sends Iraq by its TikTok id, however the list marks a country", () => {
    expect(matchPlaces(regions, ["Iraq"])).toEqual({ places: [{ label: "Iraq", id: "99237" }], dropped: [] });
    // As TikTok answered on 2026-12-27: parent "0" and no children.
    const live = parseRegions({ region_info: [{ location_id: "99237", name: "Iraq", parent_id: "0", level: "COUNTRY", region_code: "IQ" }] });
    expect(matchPlaces(live, ["Iraq"]).places).toEqual([{ label: "Iraq", id: "99237" }]);
  });

  it("never sends a city, nor a place of that name inside another country", () => {
    expect(matchPlaces(regions, ["Erbil"])).toEqual({ places: [], dropped: ["Erbil"] });
    const inside = parseRegions({ region_info: [{ location_id: "5", name: "Iraq", parent_id: "77", level: "CITY" }] });
    expect(matchPlaces(inside, ["Iraq"])).toEqual({ places: [], dropped: ["Iraq"] });
  });

  it("matches interests by name and drops the rest", () => {
    const list = parseInterests({ interest_categories: [{ interest_category_id: "25", interest_category_name: "Music" }, { id: "26", name: "News & Reading" }] });
    expect(matchInterests(list, ["music", "News & Reading", "Crypto"])).toEqual({ interests: [{ label: "music", id: "25" }, { label: "News & Reading", id: "26" }], dropped: ["Crypto"] });
  });
});

describe("tiktok identity", () => {
  const ids = parseIdentities({
    identity_list: [
      { identity_id: "id1", identity_type: "TT_USER", display_name: "MyShop" },
      { identity_id: "id2", identity_type: "BC_AUTH_TT", display_name: "other", identity_authorized_bc_id: "bc9" },
      { identity_id: "id3", identity_type: "CUSTOMIZED_USER", display_name: "fake" },
    ],
  });

  it("keeps linked TikTok accounts only, never a Custom Identity", () => {
    expect(ids.map((i) => i.id)).toEqual(["id1", "id2"]);
    expect(ids[1]).toMatchObject({ type: "BC_AUTH_TT", bcId: "bc9" });
  });

  it("picks the only one, the one named like the connected TikTok account, or asks", () => {
    expect(pickIdentity([ids[0]], {})).toMatchObject({ ok: true, identity: { id: "id1" } });
    expect(pickIdentity(ids, { connectedName: "@myshop" })).toMatchObject({ ok: true, identity: { id: "id1" } });
    expect(pickIdentity(ids, { connectedName: "nobody" })).toEqual({ ok: false, why: "choose" });
    expect(pickIdentity(ids, { chosenId: "id2" })).toMatchObject({ ok: true, identity: { id: "id2" } });
    expect(pickIdentity([], {})).toEqual({ ok: false, why: "none" });
  });

  it("reads a Spark ad code's post, account and end of authorisation", () => {
    const c = parseCodeInfo({
      item_info: { item_id: "7300000000000000009", text: "Other post" },
      video_info: { poster_url: "https://p.tiktokcdn.com/c.jpg" },
      user_info: { identity_id: "auth1", display_name: "myshop" },
      auth_info: { auth_end_time: "2026-12-08 00:00:00" },
    });
    expect(c).toMatchObject({ itemId: "7300000000000000009", caption: "Other post", cover: "https://p.tiktokcdn.com/c.jpg", identity: { type: "AUTH_CODE", id: "auth1" } });
    expect(c?.authEnd).toBe(Date.UTC(2026, 11, 8));
    expect(parseCodeInfo({ item_info: { item_id: "1" } })).toBeNull();
  });

  it("accepts a pasted code and refuses junk", () => {
    expect(cleanCode(" #abcDEF12+/= ")).toBe("#abcDEF12+/=");
    expect(cleanCode("short")).toBeNull();
    expect(cleanCode("<script>alert(1)</script>")).toBeNull();
  });
});
