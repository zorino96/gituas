// The home page's picture, drawn with HTML and CSS only: no image file, no script, and its size is set by its own
// text, so nothing moves after load. A reader who does not see it gets the same story in one paragraph.

import { heroExample } from "@/lib/site/hero-example";
import type { PublicLang } from "@/lib/site/langs";

export function HeroChat({ lang }: { lang: PublicLang }) {
  const w = heroExample(lang);
  return (
    <figure className="site-demo">
      <figcaption className="site-visually-hidden">{w.alt}</figcaption>
      <div className="site-demo-window" aria-hidden="true">
        <div className="site-demo-bar">
          <span className="site-demo-app">{w.app}</span>
          <span className="site-demo-tag">{w.example}</span>
        </div>
        <div className="site-demo-body">
          <div className="site-demo-me">
            <span className="site-demo-post">
              <i />
              {w.post}
            </span>
            {w.ask}
          </div>
          <div className="site-demo-card">
            <span className="site-demo-label">{w.check}</span>
            <span className="site-demo-quote">{w.text}</span>
          </div>
          <div className="site-demo-me yes">{w.yes}</div>
          <div className="site-demo-later">{w.later}</div>
          <div className="site-demo-comment">
            <i className="site-demo-face" />
            <p>
              <b>{w.buyer}</b> {w.comment}
            </p>
          </div>
          <div className="site-demo-comment reply">
            <i className="site-demo-face shop" />
            <p>
              <b>{w.shop}</b> {w.publicReply}
            </p>
          </div>
          <div className="site-demo-dm">
            <span className="site-demo-label">{w.direct}</span>
            <span>{w.text}</span>
          </div>
        </div>
      </div>
    </figure>
  );
}
