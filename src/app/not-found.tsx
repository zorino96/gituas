import { NotFoundScreen } from "./not-found-screen";

/**
 * An address that leads nowhere. It must NOT read the request (its cookies or headers): this component is part of the
 * root layout's tree, so a request-time read here makes every page of the site render on demand instead of being built
 * once (found 2026-12-09: it was why the whole public website was server-rendered on each visit with no cache headers).
 * The screen picks the visitor's saved language in the browser instead (English until then).
 */
export default function NotFound() {
  return <NotFoundScreen />;
}
