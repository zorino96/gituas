// OpenAI's domain-verification challenge for the ChatGPT app directory: the token the OpenAI portal shows is set once as
// OPENAI_APPS_CHALLENGE and served here as plain text. Not set = not found, so nothing is served by default.
export const dynamic = "force-dynamic";

export function GET(): Response {
  const token = (process.env.OPENAI_APPS_CHALLENGE ?? "").trim();
  if (!token || token.length > 200 || /[^\x21-\x7e]/.test(token)) return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  return new Response(token, { status: 200, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
}
