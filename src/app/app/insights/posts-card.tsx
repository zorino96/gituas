import type { PostPerformance } from "@/lib/publishers/instagram-post-insights";
import type { Dict } from "@/lib/i18n";
import { ago } from "../format";

type Posts = Dict["insights"]["posts"];

// The numbers shown under each post, in this order; a number Meta did not send is left out.
const SHOWN = ["views", "reach", "saved", "shares", "follows", "profile_visits"] as const;

/**
 * "Which post sold?": the last Instagram posts with their own numbers. Carousels have no insights from
 * Meta, so they say so instead of showing zeros; posts that failed to load say that.
 */
export function PostsCard({ data, t }: { data: PostPerformance[] | null; t: Dict }) {
  const p = t.insights.posts;
  return (
    <>
      <p className="gm-sec">{p.sec}</p>
      <div className="gm-card">
        {data === null ? (
          <p className="gm-note" style={{ margin: 0 }}>{p.failed}</p>
        ) : data.length === 0 ? (
          <p className="gm-sub" style={{ margin: 0 }}>{p.empty}</p>
        ) : (
          data.map((post) => <Row key={post.id} post={post} p={p} t={t} />)
        )}
      </div>
    </>
  );
}

function Row({ post, p, t }: { post: PostPerformance; p: Posts; t: Dict }) {
  const nums = SHOWN.flatMap((k) => (post.metrics[k] === undefined ? [] : [{ k, v: post.metrics[k] as number }]));
  const watch = post.metrics.avg_watch_seconds;
  return (
    <div className="gm-rank" style={{ alignItems: "flex-start" }}>
      {post.thumbnailUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={post.thumbnailUrl} alt="" className="gm-thumb" style={{ width: 44, height: 44, flexBasis: 44 }} />
      ) : (
        <div className="gm-thumb" style={{ width: 44, height: 44, flexBasis: 44 }} aria-hidden="true" />
      )}
      <div style={{ minWidth: 0, flex: 1 }}>
        <div className="gm-row" style={{ gap: 6 }}>
          <span className="gm-plat IG">{p.kinds[post.kind]}</span>
          {post.timestamp && <span className="gm-time">{ago(post.timestamp, t)}</span>}
        </div>
        <div className="gm-time" dir="auto" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: "62vw" }}>
          {post.permalink ? (
            <a href={post.permalink} target="_blank" rel="noreferrer" className="gm-link">{post.caption || t.common.noText}</a>
          ) : (
            post.caption || t.common.noText
          )}
        </div>
        {post.status === "carousel" ? (
          <p className="gm-hint" style={{ margin: "4px 0 0" }}>{p.carousel}</p>
        ) : post.status === "failed" ? (
          <p className="gm-hint" style={{ margin: "4px 0 0" }}>{p.unavailable}</p>
        ) : (
          <div className="gm-row" style={{ gap: 10, flexWrap: "wrap", marginTop: 4 }}>
            {nums.map((n) => (
              <span key={n.k} className="gm-time">
                {p.labels[n.k]} <b>{t.fmt.num(n.v)}</b>
              </span>
            ))}
            {watch !== undefined && (
              <span className="gm-time">
                {p.watch} <b>{p.seconds(watch)}</b>
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
