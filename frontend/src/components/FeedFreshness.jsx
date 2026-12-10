export default function FeedFreshness({ feeds = {} }) {
  const entries = Object.entries(feeds);
  if (!entries.length) return null;
  return <details className="feed-freshness"><summary>Feed freshness · updates every 30 seconds{entries.some(([, feed]) => feed.status === "stale") ? " · some feeds stale" : ""}</summary><div>{entries.map(([name, feed]) => <span key={name} className={feed.status === "stale" ? "is-stale" : ""}><strong>{name}</strong> {feed.lastSuccess ? `last success ${new Date(feed.lastSuccess).toLocaleTimeString()}` : "no successful sync"}{feed.error ? ` · ${feed.error}` : ""}</span>)}</div></details>;
}
