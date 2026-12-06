// The optional settings of an Instagram post (G-34 to G-39): the Reel cover, collaborators, tagged accounts, alt text, the "made with AI" label,
// a location, a trial Reel and the Reel's audio name. Pure: it only turns the person's choices into the container fields of
// POST /{ig-user-id}/media and says which choices cannot apply to this kind of post. No network, no database.
//
// Field rules (Meta's media reference, Instagram API with Instagram Login):
//   cover_url        a public JPEG, Reels only; when thumb_offset (milliseconds into the video) is sent as well, the cover wins.
//   collaborators    up to 3 usernames, feed photos and Reels (not Stories); the invitee must accept.
//   user_tags        [{username, x, y}]; x and y (0 to 1) are required on a photo, optional on a Story, not used on a Reel.
//   alt_text         up to 1000 characters, photos only.
//   is_ai_generated  photos, videos and Reels.
//   location_id      the id of a Page that has a location; not on Stories.
//   trial_params     {graduation_strategy: MANUAL | SS_PERFORMANCE}, Reels only (shown to non-followers first).
//   audio_name       Reels only.
// A list or an object goes in as a JSON string, as every Graph form field does.

export type IgPostKind = "IMAGE" | "REEL" | "STORY";

export interface IgPostOptions {
  /** A Reel cover: a public https JPEG. */
  coverUrl?: string;
  /** A Reel cover taken from the video, milliseconds from the start. Ignored when coverUrl is given. */
  thumbOffsetMs?: number;
  /** Up to 3 Instagram usernames to invite as co-authors. */
  collaborators?: string[];
  /** Accounts tagged in the picture (x and y from 0 to 1, from the left and the top). */
  userTags?: { username: string; x?: number; y?: number }[];
  altText?: string;
  /** The picture or video was made with AI: Instagram shows its AI label. */
  aiGenerated?: boolean;
  /** The id of a Facebook Page that has a location (the place's Page id). */
  locationId?: string;
  /** A trial Reel: shown to people who do not follow the account first. MANUAL: the owner shares it to followers later. SS_PERFORMANCE: Instagram decides. */
  trial?: "MANUAL" | "SS_PERFORMANCE";
  audioName?: string;
}

export const MAX_COLLABORATORS = 3;
export const MAX_USER_TAGS = 20;
export const ALT_TEXT_MAX = 1000;

/** An Instagram username as typed by a person: no @, no spaces, lower case; null when it cannot be one. */
export function cleanUsername(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.trim().replace(/^@+/, "").toLowerCase();
  return /^[a-z0-9._]{1,30}$/.test(name) ? name : null;
}

const unit = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1;

export interface IgOptionParams {
  /** The container fields to add (all strings, ready for a form body). */
  params: Record<string, string>;
  /** What the person asked for that this kind of post does not take (named in plain words): it is not sent. */
  ignored: string[];
  /** What is wrong with a choice (a bad username, a tag without a position): the post must not go out until it is fixed. */
  problems: string[];
}

/** The container fields for these options on this kind of post. */
export function igOptionParams(options: IgPostOptions | undefined, kind: IgPostKind): IgOptionParams {
  const params: Record<string, string> = {};
  const ignored: string[] = [];
  const problems: string[] = [];
  const o = options ?? {};

  if (o.coverUrl !== undefined || o.thumbOffsetMs !== undefined) {
    if (kind !== "REEL") ignored.push("the cover (only a Reel has one)");
    else if (o.coverUrl !== undefined) {
      if (!/^https:\/\/[^\s]+\.jpe?g(\?[^\s]*)?$/i.test(o.coverUrl)) problems.push("The cover must be a public https JPEG picture.");
      else params.cover_url = o.coverUrl;
    } else if (typeof o.thumbOffsetMs === "number") {
      if (!Number.isFinite(o.thumbOffsetMs) || o.thumbOffsetMs < 0) problems.push("The cover frame must be a time from the start of the video, in milliseconds (0 or more).");
      else params.thumb_offset = String(Math.round(o.thumbOffsetMs));
    }
  }

  if (o.collaborators !== undefined && o.collaborators.length) {
    if (kind === "STORY") ignored.push("collaborators (a Story cannot have co-authors)");
    else {
      const names = o.collaborators.map(cleanUsername);
      if (names.some((n) => n === null)) problems.push("A collaborator is not a valid Instagram username.");
      else {
        const unique = [...new Set(names as string[])];
        if (unique.length > MAX_COLLABORATORS) problems.push(`At most ${MAX_COLLABORATORS} collaborators.`);
        else params.collaborators = JSON.stringify(unique);
      }
    }
  }

  if (o.userTags !== undefined && o.userTags.length) {
    if (o.userTags.length > MAX_USER_TAGS) problems.push(`At most ${MAX_USER_TAGS} tagged accounts.`);
    else {
      const tags: { username: string; x?: number; y?: number }[] = [];
      for (const t of o.userTags) {
        const username = cleanUsername(t.username);
        if (!username) {
          problems.push("A tagged account is not a valid Instagram username.");
          continue;
        }
        const placed = t.x !== undefined || t.y !== undefined;
        if (placed && (!unit(t.x) || !unit(t.y))) {
          problems.push(`The tag position of ${username} must have x and y between 0 and 1.`);
          continue;
        }
        if (kind === "IMAGE" && !placed) {
          problems.push(`A tag on a photo needs a position: give x and y (0 to 1) for ${username}.`);
          continue;
        }
        // A Reel takes the username only.
        tags.push(kind === "REEL" || !placed ? { username } : { username, x: t.x, y: t.y });
      }
      if (tags.length) params.user_tags = JSON.stringify(tags);
    }
  }

  if (o.altText !== undefined && o.altText.trim()) {
    if (kind !== "IMAGE") ignored.push("alt text (only a photo takes it)");
    else if (Array.from(o.altText).length > ALT_TEXT_MAX) problems.push(`Alt text is at most ${ALT_TEXT_MAX} characters.`);
    else params.alt_text = o.altText.trim();
  }

  if (o.aiGenerated === true) {
    if (kind === "STORY") ignored.push("the AI label (Instagram does not document it for Stories)");
    else params.is_ai_generated = "true";
  }

  if (o.locationId !== undefined && o.locationId.trim()) {
    if (kind === "STORY") ignored.push("the location (a Story takes none through the API)");
    else if (!/^\d{3,25}$/.test(o.locationId.trim())) problems.push("The location must be the numeric id of a Facebook Page that has a place.");
    else params.location_id = o.locationId.trim();
  }

  if (o.trial !== undefined) {
    if (kind !== "REEL") ignored.push("trial mode (only a Reel can be a trial)");
    else params.trial_params = JSON.stringify({ graduation_strategy: o.trial });
  }

  if (o.audioName !== undefined && o.audioName.trim()) {
    if (kind !== "REEL") ignored.push("the audio name (only a Reel has one)");
    else params.audio_name = Array.from(o.audioName.trim()).slice(0, 100).join("");
  }

  return { params, ignored, problems };
}

/** Same as igOptionParams but from the raw, untrusted object a browser could send: unknown keys and wrong types are dropped. */
export function sanitizeIgOptions(raw: unknown): IgPostOptions | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const out: IgPostOptions = {};
  if (typeof r.coverUrl === "string") out.coverUrl = r.coverUrl.trim().slice(0, 1000);
  if (typeof r.thumbOffsetMs === "number" && Number.isFinite(r.thumbOffsetMs)) out.thumbOffsetMs = r.thumbOffsetMs;
  if (Array.isArray(r.collaborators)) out.collaborators = r.collaborators.filter((x): x is string => typeof x === "string").slice(0, 10);
  if (Array.isArray(r.userTags)) {
    out.userTags = r.userTags
      .filter((t): t is Record<string, unknown> => !!t && typeof t === "object" && typeof (t as Record<string, unknown>).username === "string")
      .slice(0, MAX_USER_TAGS + 1)
      .map((t) => ({ username: String(t.username), ...(typeof t.x === "number" ? { x: t.x } : {}), ...(typeof t.y === "number" ? { y: t.y } : {}) }));
  }
  if (typeof r.altText === "string") out.altText = r.altText.slice(0, ALT_TEXT_MAX + 1);
  if (r.aiGenerated === true) out.aiGenerated = true;
  if (typeof r.locationId === "string") out.locationId = r.locationId.slice(0, 40);
  if (r.trial === "MANUAL" || r.trial === "SS_PERFORMANCE") out.trial = r.trial;
  if (typeof r.audioName === "string") out.audioName = r.audioName.slice(0, 200);
  return Object.keys(out).length ? out : undefined;
}
