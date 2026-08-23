export function extractStatusId(input) {
  if (!input || typeof input !== "string") {
    throw new Error("Missing X/Twitter URL");
  }

  const value = input.trim();

  if (/^\d+$/.test(value)) return value;

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Invalid URL");
  }

  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const allowed = new Set(["x.com", "twitter.com", "mobile.twitter.com"]);
  if (!allowed.has(host)) {
    throw new Error("URL must be from x.com or twitter.com");
  }

  const match = url.pathname.match(/\/status(?:es)?\/(\d+)/i);
  if (!match) {
    throw new Error("Could not find a post ID in that URL");
  }

  return match[1];
}

export function canonicalUrl(id, handle) {
  const username = (handle || "i").replace(/^@/, "");
  return `https://x.com/${username}/status/${id}`;
}

function normaliseHandle(handle) {
  if (!handle) return null;
  return handle.startsWith("@") ? handle : `@${handle}`;
}

function cleanText(text) {
  return String(text || "").replace(/\r\n/g, "\n").trim();
}

function mediaFromSyndication(raw) {
  const list = Array.isArray(raw?.mediaDetails) ? raw.mediaDetails : [];
  return list.map((item) => ({
    type: item.type || null,
    url:
      item.media_url_https ||
      item.media_url ||
      item.video_info?.variants?.find(v => v.url)?.url ||
      null,
    alt_text: item.ext_alt_text || null
  })).filter(x => x.url);
}

function quoteFromSyndication(raw) {
  const q = raw?.quoted_tweet;
  if (!q) return null;

  const handle = normaliseHandle(q?.user?.screen_name);
  return {
    id: q.id_str || null,
    url: q.id_str ? canonicalUrl(q.id_str, handle) : null,
    author: {
      name: q?.user?.name || null,
      handle
    },
    text: cleanText(q.text),
    created_at: q.created_at || null
  };
}

export function normaliseSyndication(raw, requestedId) {
  if (!raw || typeof raw !== "object" || !raw.text) {
    throw new Error("Syndication returned no usable post");
  }

  const id = raw.id_str || requestedId;
  const handle = normaliseHandle(raw?.user?.screen_name);

  return {
    id,
    url: canonicalUrl(id, handle),
    author: {
      name: raw?.user?.name || null,
      handle
    },
    text: cleanText(raw.text),
    created_at: raw.created_at || null,
    quoted_post: quoteFromSyndication(raw),
    media: mediaFromSyndication(raw),
    source: "syndication"
  };
}

export function normaliseFxTwitter(raw, requestedId) {
  const s = raw?.status;
  if (!s || typeof s !== "object" || !s.text) {
    throw new Error("FxTwitter returned no usable post");
  }

  const handle = normaliseHandle(
    s?.author?.screen_name ||
    s?.author?.username ||
    s?.author?.handle
  );

  const quote = s.quote && s.quote.text ? {
    id: s.quote.id || null,
    url: s.quote.url || (s.quote.id ? canonicalUrl(s.quote.id, s.quote?.author?.screen_name || s.quote?.author?.username) : null),
    author: {
      name: s.quote?.author?.name || s.quote?.author?.display_name || null,
      handle: normaliseHandle(s.quote?.author?.screen_name || s.quote?.author?.username || s.quote?.author?.handle)
    },
    text: cleanText(s.quote.text),
    created_at: s.quote.created_at || null
  } : null;

  const mediaItems = Array.isArray(s.media?.all)
    ? s.media.all
    : Array.isArray(s.media)
      ? s.media
      : [];

  return {
    id: String(s.id || requestedId),
    url: s.url || canonicalUrl(String(s.id || requestedId), handle),
    author: {
      name: s?.author?.name || s?.author?.display_name || null,
      handle
    },
    text: cleanText(s.text),
    created_at: s.created_at || null,
    quoted_post: quote,
    media: mediaItems.map(m => ({
      type: m.type || null,
      url: m.url || m.thumbnail_url || null,
      alt_text: m.alt_text || null
    })).filter(x => x.url),
    source: "fxtwitter"
  };
}

export function formatPost(post) {
  const bylineBits = [];
  if (post.author?.name) bylineBits.push(post.author.name);
  if (post.author?.handle) bylineBits.push(`(${post.author.handle})`);

  const out = [];
  if (bylineBits.length) out.push(bylineBits.join(" "));
  if (post.created_at) out.push(post.created_at);
  if (out.length) out.push("");

  out.push(post.text || "");

  if (post.quoted_post) {
    const q = post.quoted_post;
    out.push("");
    out.push("Quoted post:");
    const qByline = [q.author?.name, q.author?.handle ? `(${q.author.handle})` : null]
      .filter(Boolean).join(" ");
    if (qByline) out.push(qByline);
    out.push(q.text || "");
    if (q.url) out.push(q.url);
  }

  if (post.media?.length) {
    out.push("");
    out.push("Media:");
    for (const item of post.media) {
      out.push(item.alt_text ? `${item.url} — ${item.alt_text}` : item.url);
    }
  }

  out.push("");
  out.push(`Source: ${post.url}`);

  return out.join("\n").trim();
}
