// Rich message templates (G-26): the pure rules for building the `components` of a template that Meta reviews: header (text, picture,
// video or file), body with variables and their examples, footer, buttons. No network and no database, so the screen can import it too.
// Docs: https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/components
//
// Meta's limits: header text 60 characters and one variable; body 1024; footer 60 and no variable; button label 25; up to 10 buttons in
// all (quick reply up to 10, link up to 2, phone 1); a link is up to 2000 characters with at most one variable at its end; quick replies
// must sit together (all before or all after the other buttons). Every variable needs an example, or Meta refuses the template.

import { placeholders, type WaTemplateComponent } from "@/lib/whatsapp/template-rules";

export const HEADER_TEXT_MAX = 60;
export const BODY_MAX = 1024;
export const FOOTER_MAX = 60;
export const BUTTON_TEXT_MAX = 25;
export const BUTTONS_MAX = 10;
export const URL_BUTTONS_MAX = 2;
export const URL_MAX = 2000;
export const EXAMPLE_MAX = 200;

export type RichHeader = "none" | "text" | "IMAGE" | "VIDEO" | "DOCUMENT";
export type RichButtonType = "quick_reply" | "url" | "phone";

/** What the form holds (flat strings, so it travels to the server action as it is). */
export interface RichInput {
  header: RichHeader;
  /** Header text (header = "text"). One variable at most; its example is `headerExample`. */
  headerText: string;
  headerExample: string;
  /** A picture, video or file already on Gituas storage, used as the sample Meta reviews (header = IMAGE | VIDEO | DOCUMENT). */
  headerMediaUrl: string;
  body: string;
  /** An example value for each body variable, by variable ("1", "2" or its name). */
  examples: Record<string, string>;
  footer: string;
  buttons: { type: RichButtonType; text: string; /** link address or phone number */ value: string; /** a full example link when the address has {{1}} */ example: string }[];
}

export const emptyRichInput = (): RichInput => ({ header: "none", headerText: "", headerExample: "", headerMediaUrl: "", body: "", examples: {}, footer: "", buttons: [] });

export type RichReason =
  | "body_empty"
  | "body_too_long"
  | "variables"
  | "mixed_format"
  | "example_missing"
  | "header_text_empty"
  | "header_too_long"
  | "header_variables"
  | "header_media_missing"
  | "footer_too_long"
  | "footer_variables"
  | "button_text"
  | "button_count"
  | "button_order"
  | "button_url"
  | "button_url_example"
  | "button_phone";

export type RichBuild =
  | { ok: true; components: Record<string, unknown>[]; parameterFormat: "POSITIONAL" | "NAMED"; vars: string[] }
  | { ok: false; reason: RichReason; detail?: string };

const len = (s: string) => [...s].length;
const cleanExample = (s: unknown): string => (typeof s === "string" ? s.replace(/[\r\n\t]+/g, " ").trim() : "");
const NAME_OK = /^[a-z][a-z0-9_]*$/;

/**
 * The components of a template for Meta, or the first rule that is broken. `mediaHandle` is the sample handle from Meta's upload
 * (see uploadTemplateSample) and is needed only for a picture, video or file header.
 */
export function buildRichComponents(input: RichInput, mediaHandle: string | null): RichBuild {
  const body = input.body.trim();
  if (!body) return { ok: false, reason: "body_empty" };
  if (len(body) > BODY_MAX) return { ok: false, reason: "body_too_long" };

  const bodyVars = placeholders(body);
  const headerText = input.header === "text" ? input.headerText.trim() : "";
  if (input.header === "text") {
    if (!headerText) return { ok: false, reason: "header_text_empty" };
    if (len(headerText) > HEADER_TEXT_MAX) return { ok: false, reason: "header_too_long" };
  }
  const headerVars = placeholders(headerText);
  if (headerVars.length > 1) return { ok: false, reason: "header_variables" };

  const all = [...bodyVars, ...headerVars];
  const named = all.some((v) => !/^\d+$/.test(v));
  if (named && all.some((v) => /^\d+$/.test(v))) return { ok: false, reason: "mixed_format" };
  if (named) {
    const bad = all.find((v) => !NAME_OK.test(v));
    if (bad) return { ok: false, reason: "variables", detail: bad };
  } else {
    // Body variables are {{1}}..{{n}} with no gap; the header's one variable is {{1}}.
    const sorted = [...bodyVars].sort((a, b) => Number(a) - Number(b));
    if (sorted.some((v, i) => Number(v) !== i + 1)) return { ok: false, reason: "variables" };
    if (headerVars.length === 1 && headerVars[0] !== "1") return { ok: false, reason: "variables", detail: headerVars[0] };
  }
  const vars = named ? bodyVars : [...bodyVars].sort((a, b) => Number(a) - Number(b));

  const components: Record<string, unknown>[] = [];

  // HEADER
  if (input.header === "text") {
    const c: Record<string, unknown> = { type: "HEADER", format: "TEXT", text: headerText };
    if (headerVars.length === 1) {
      const ex = cleanExample(input.headerExample);
      if (!ex || len(ex) > EXAMPLE_MAX) return { ok: false, reason: "example_missing", detail: headerVars[0] };
      c.example = named ? { header_text_named_params: [{ param_name: headerVars[0], example: ex }] } : { header_text: [ex] };
    }
    components.push(c);
  } else if (input.header !== "none") {
    if (!mediaHandle) return { ok: false, reason: "header_media_missing" };
    components.push({ type: "HEADER", format: input.header, example: { header_handle: [mediaHandle] } });
  }

  // BODY
  const bodyC: Record<string, unknown> = { type: "BODY", text: body };
  if (vars.length > 0) {
    const ex = vars.map((v) => cleanExample(input.examples[v]));
    const missing = ex.findIndex((e) => !e || len(e) > EXAMPLE_MAX);
    if (missing >= 0) return { ok: false, reason: "example_missing", detail: vars[missing] };
    bodyC.example = named ? { body_text_named_params: vars.map((v, i) => ({ param_name: v, example: ex[i] })) } : { body_text: [ex] };
  }
  components.push(bodyC);

  // FOOTER
  const footer = input.footer.trim();
  if (footer) {
    if (len(footer) > FOOTER_MAX) return { ok: false, reason: "footer_too_long" };
    if (/\{\{/.test(footer)) return { ok: false, reason: "footer_variables" };
    components.push({ type: "FOOTER", text: footer });
  }

  // BUTTONS
  if (input.buttons.length > 0) {
    if (input.buttons.length > BUTTONS_MAX) return { ok: false, reason: "button_count" };
    if (input.buttons.filter((b) => b.type === "url").length > URL_BUTTONS_MAX) return { ok: false, reason: "button_count" };
    if (input.buttons.filter((b) => b.type === "phone").length > 1) return { ok: false, reason: "button_count" };
    // Quick replies sit together, before or after the other buttons.
    const kinds = input.buttons.map((b) => (b.type === "quick_reply" ? "q" : "o"));
    let changes = 0;
    for (let i = 1; i < kinds.length; i++) if (kinds[i] !== kinds[i - 1]) changes++;
    if (changes > 1) return { ok: false, reason: "button_order" };

    const buttons: Record<string, unknown>[] = [];
    for (const b of input.buttons) {
      const text = b.text.trim();
      if (!text || len(text) > BUTTON_TEXT_MAX) return { ok: false, reason: "button_text" };
      if (b.type === "quick_reply") {
        buttons.push({ type: "QUICK_REPLY", text });
      } else if (b.type === "url") {
        const url = b.value.trim();
        if (!/^https?:\/\/[^\s{}]+(\{\{1\}\})?$/.test(url) || len(url) > URL_MAX) return { ok: false, reason: "button_url" };
        const out: Record<string, unknown> = { type: "URL", text, url };
        if (url.endsWith("{{1}}")) {
          const ex = cleanExample(b.example);
          if (!ex.startsWith(url.slice(0, -5)) || ex.length <= url.length - 5 || len(ex) > URL_MAX) return { ok: false, reason: "button_url_example" };
          out.example = [ex];
        }
        buttons.push(out);
      } else {
        const phone = b.value.replace(/[^\d]/g, "");
        if (phone.length < 6 || phone.length > 20) return { ok: false, reason: "button_phone" };
        buttons.push({ type: "PHONE_NUMBER", text, phone_number: phone });
      }
    }
    components.push({ type: "BUTTONS", buttons });
  }

  return { ok: true, components, parameterFormat: named ? "NAMED" : "POSITIONAL", vars };
}

/**
 * The form for an existing template (to edit it): read back from the components Meta lists. A picture, video or file header comes back as
 * its kind with no file: Meta's sample cannot be re-used, the owner picks the sample again.
 */
export function inputFromComponents(components: WaTemplateComponent[] | undefined): RichInput {
  const out = emptyRichInput();
  for (const c of components ?? []) {
    const type = String(c.type).toUpperCase();
    if (type === "HEADER") {
      const format = String(c.format ?? "TEXT").toUpperCase();
      if (format === "TEXT") {
        out.header = "text";
        out.headerText = c.text ?? "";
        const ex = c.example;
        out.headerExample = ex?.header_text?.[0] ?? ex?.header_text_named_params?.[0]?.example ?? "";
      } else if (format === "IMAGE" || format === "VIDEO" || format === "DOCUMENT") {
        out.header = format;
      }
    } else if (type === "BODY") {
      out.body = c.text ?? "";
      const vars = placeholders(out.body);
      const named = c.example?.body_text_named_params;
      const pos = c.example?.body_text?.[0];
      for (const v of vars) {
        out.examples[v] = named?.find((p) => p.param_name === v)?.example ?? (/^\d+$/.test(v) ? pos?.[Number(v) - 1] : undefined) ?? "";
      }
    } else if (type === "FOOTER") {
      out.footer = c.text ?? "";
    } else if (type === "BUTTONS") {
      for (const b of c.buttons ?? []) {
        const bt = String(b.type).toUpperCase();
        if (bt === "QUICK_REPLY") out.buttons.push({ type: "quick_reply", text: b.text ?? "", value: "", example: "" });
        else if (bt === "URL") out.buttons.push({ type: "url", text: b.text ?? "", value: b.url ?? "", example: b.example?.[0] ?? "" });
        else if (bt === "PHONE_NUMBER") out.buttons.push({ type: "phone", text: b.text ?? "", value: b.phone_number ?? "", example: "" });
      }
    }
  }
  return out;
}

const HEADERS: readonly RichHeader[] = ["none", "text", "IMAGE", "VIDEO", "DOCUMENT"];
const BUTTON_TYPES: readonly RichButtonType[] = ["quick_reply", "url", "phone"];
const s = (v: unknown, max = 5000): string => (typeof v === "string" ? v.slice(0, max) : "");

/** A form that came over the wire (server action, MCP): every field made a string of the right kind, so the builder cannot throw. */
export function cleanRichInput(raw: unknown): RichInput {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const examples: Record<string, string> = {};
  if (r.examples && typeof r.examples === "object") for (const [k, v] of Object.entries(r.examples as Record<string, unknown>).slice(0, 50)) examples[k.slice(0, 64)] = s(v, 400);
  const buttons = (Array.isArray(r.buttons) ? r.buttons : []).slice(0, 20).map((b) => {
    const o = (b && typeof b === "object" ? b : {}) as Record<string, unknown>;
    const type = BUTTON_TYPES.includes(o.type as RichButtonType) ? (o.type as RichButtonType) : "quick_reply";
    return { type, text: s(o.text, 100), value: s(o.value, 2100), example: s(o.example, 2100) };
  });
  return {
    header: HEADERS.includes(r.header as RichHeader) ? (r.header as RichHeader) : "none",
    headerText: s(r.headerText, 200),
    headerExample: s(r.headerExample, 400),
    headerMediaUrl: s(r.headerMediaUrl, 2100),
    body: s(r.body, 3000),
    examples,
    footer: s(r.footer, 200),
    buttons,
  };
}

/** Can the edit form faithfully re-send this template? Not if it has parts the form cannot hold (carousel, offer, copy-code or flow button...). */
export function richEditable(components: WaTemplateComponent[] | undefined, category: string): boolean {
  if (category !== "MARKETING" && category !== "UTILITY") return false;
  if (!components?.some((c) => String(c.type).toUpperCase() === "BODY")) return false;
  for (const c of components) {
    const type = String(c.type).toUpperCase();
    if (type === "HEADER") {
      if (!["TEXT", "IMAGE", "VIDEO", "DOCUMENT"].includes(String(c.format ?? "TEXT").toUpperCase())) return false;
    } else if (type === "BUTTONS") {
      for (const b of c.buttons ?? []) if (!["QUICK_REPLY", "URL", "PHONE_NUMBER"].includes(String(b.type).toUpperCase())) return false;
    } else if (type !== "BODY" && type !== "FOOTER") return false;
  }
  return true;
}
