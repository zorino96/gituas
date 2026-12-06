// Message templates with variables (G-25): reading what a template needs, checking the values and building the Cloud API body.
// Pure functions, no network. Docs: https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/components
//
// What is supported: a template whose only variables are in the BODY text, positional ({{1}}, {{2}}) or named ({{first_name}}), with
// static or no header, a static footer and buttons that carry no value (quick replies, call, fixed link). A template that needs a media
// header, a variable in the header, a dynamic link, a copy-code or flow button, a carousel or a limited-time offer is NOT sendable from
// here yet: `sendable` is false and `why` says what is missing, so nobody is shown a send button that Meta would refuse.

export interface WaTemplateComponent {
  type?: string;
  format?: string;
  text?: string;
  buttons?: { type?: string; url?: string; text?: string; phone_number?: string; example?: string[] }[];
  /** The sample values Meta keeps with the template (read back by the edit form, G-26). */
  example?: {
    header_text?: string[];
    header_text_named_params?: { param_name?: string; example?: string }[];
    header_handle?: string[];
    body_text?: string[][];
    body_text_named_params?: { param_name?: string; example?: string }[];
  };
}

export type UnsupportedWhy = "header_media" | "header_variable" | "button_value" | "component" | "variables";

export interface WaTemplateShape {
  /** The body text with its {{...}} placeholders. */
  bodyText: string;
  /** The variables in the order values must be given: 1..n for positional, order of first appearance for named. */
  vars: string[];
  named: boolean;
  sendable: boolean;
  why?: UnsupportedWhy;
}

const PLACEHOLDER = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;
/** Longest value for one variable (WhatsApp counts the whole body at 1024 once filled; this keeps a value from swamping it). */
export const MAX_PARAM = 512;
export const MAX_RENDERED = 1024;

/** The placeholders of a text in order of first appearance. */
export function placeholders(text: string): string[] {
  const seen: string[] = [];
  for (const m of text.matchAll(PLACEHOLDER)) if (!seen.includes(m[1])) seen.push(m[1]);
  return seen;
}

export function shapeOfTemplate(components: WaTemplateComponent[] | undefined, parameterFormat?: string): WaTemplateShape {
  const list = components ?? [];
  const body = list.find((c) => String(c.type).toUpperCase() === "BODY");
  const bodyText = body?.text ?? "";
  const found = placeholders(bodyText);
  const named = String(parameterFormat ?? "").toUpperCase() === "NAMED" || found.some((v) => !/^\d+$/.test(v));
  let vars = found;
  let why: UnsupportedWhy | undefined;
  if (!named) {
    vars = [...found].sort((a, b) => Number(a) - Number(b));
    // Positional values must be 1..n with no gap, or the values cannot be matched to the placeholders.
    if (vars.some((v, i) => Number(v) !== i + 1)) why = "variables";
  }
  for (const c of list) {
    const type = String(c.type).toUpperCase();
    if (type === "BODY" || type === "FOOTER") continue;
    if (type === "HEADER") {
      const format = String(c.format ?? "TEXT").toUpperCase();
      if (format !== "TEXT") why ??= "header_media";
      else if (placeholders(c.text ?? "").length > 0) why ??= "header_variable";
    } else if (type === "BUTTONS") {
      for (const b of c.buttons ?? []) {
        const bt = String(b.type).toUpperCase();
        if (bt === "QUICK_REPLY" || bt === "PHONE_NUMBER") continue;
        if (bt === "URL" && !/\{\{/.test(b.url ?? "")) continue;
        why ??= "button_value";
      }
    } else {
      why ??= "component";
    }
  }
  return { bodyText, vars, named, sendable: !why, ...(why ? { why } : {}) };
}

/** One value as WhatsApp accepts it: no new lines or tabs, no run of more than four spaces. Empty after cleaning means refused. */
export function cleanParam(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const v = raw.replace(/[\r\n\t]+/g, " ").replace(/ {5,}/g, "    ").trim();
  if (!v || [...v].length > MAX_PARAM) return null;
  return v;
}

/** The body text with the values in place (what the buyer will read; also what the screen and the chat card preview). */
export function renderTemplate(shape: Pick<WaTemplateShape, "bodyText" | "vars">, params: string[]): string {
  return shape.bodyText.replace(PLACEHOLDER, (_m, key: string) => {
    const i = shape.vars.indexOf(key);
    return i >= 0 && params[i] != null ? params[i] : "";
  });
}

export type TemplateBuild =
  | { ok: true; template: Record<string, unknown>; params: string[]; rendered: string }
  | { ok: false; reason: "unsupported" | "count" | "param" | "too_long"; expected?: number; why?: UnsupportedWhy };

/** The `template` object of a type=template message, with the body values. A template with no variables is sent as before (no components). */
export function buildTemplate(name: string, language: string, shape: WaTemplateShape, values: readonly unknown[] = []): TemplateBuild {
  if (!shape.sendable) return { ok: false, reason: "unsupported", why: shape.why };
  if (values.length !== shape.vars.length) return { ok: false, reason: "count", expected: shape.vars.length };
  const params: string[] = [];
  for (const raw of values) {
    const v = cleanParam(raw);
    if (v === null) return { ok: false, reason: "param" };
    params.push(v);
  }
  const rendered = renderTemplate(shape, params);
  if ([...rendered].length > MAX_RENDERED) return { ok: false, reason: "too_long" };
  const template: Record<string, unknown> = { name, language: { code: language } };
  if (params.length > 0) {
    template.components = [
      {
        type: "body",
        parameters: params.map((text, i) => (shape.named ? { type: "text", parameter_name: shape.vars[i], text } : { type: "text", text })),
      },
    ];
  }
  return { ok: true, template, params, rendered };
}
