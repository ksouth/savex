export function parsePostInput(input) {
  if (!input || typeof input !== "string") {
    throw new Error("Missing X/Twitter URL");
  }

  const value = input.trim();

  if (/^\d+$/.test(value)) {
    return { id: value, handle: null };
  }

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

  const match = url.pathname.match(/^\/([^/]+)\/status(?:es)?\/(\d+)/i);
  if (!match) {
    throw new Error("Could not find a post ID in that URL");
  }

  return { id: match[2], handle: match[1] };
}

export function extractStatusId(input) {
  return parsePostInput(input).id;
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
    article: null,
    quoted_post: quoteFromSyndication(raw),
    media: mediaFromSyndication(raw),
    source: "syndication"
  };
}

function applyEntityLinks(text, entityRanges, entityMap) {
  if (!text || !Array.isArray(entityRanges) || !entityMap) return text || "";

  // Work backwards so offsets remain valid.
  const ranges = [...entityRanges].sort((a, b) => (b.offset || 0) - (a.offset || 0));

  let out = text;
  for (const r of ranges) {
    const entity = entityMap[String(r.key)] ?? entityMap[r.key];
    const data = entity?.data || {};
    const url =
      data.url ||
      data.href ||
      data.link ||
      data.expanded_url ||
      data?.link_data?.url;

    if (!url || !Number.isInteger(r.offset) || !Number.isInteger(r.length)) continue;

    const start = r.offset;
    const end = start + r.length;
    const label = out.slice(start, end);
    if (!label) continue;

    out = out.slice(0, start) + `${label} (${url})` + out.slice(end);
  }
  return out;
}

export function articleToText(article) {
  if (!article || typeof article !== "object") return null;

  const title = cleanText(article.title);
  const preview = cleanText(article.preview_text || article.previewText);

  const content = article.content || article.content_state || article.contentState || {};
  const blocks =
    Array.isArray(content.blocks) ? content.blocks :
    Array.isArray(article.blocks) ? article.blocks :
    [];

  const entityMap = content.entityMap || content.entity_map || article.entityMap || article.entity_map || {};

  const lines = [];
  if (title) lines.push(title);

  for (const block of blocks) {
    if (!block || typeof block !== "object") continue;
    let t = cleanText(applyEntityLinks(String(block.text || ""), block.entityRanges, entityMap));
    const type = block.type || "unstyled";

    // Atomic blocks are usually images/embeds and often have no visible text.
    if (!t && type === "atomic") continue;
    if (!t) {
      if (lines.length && lines[lines.length - 1] !== "") lines.push("");
      continue;
    }

    if (type === "unordered-list-item") t = `• ${t}`;
    else if (type === "ordered-list-item") t = `${Number(block.depth || 0) + 1}. ${t}`;

    lines.push(t);
  }

  // Some FxTwitter versions expose ready-made article text.
  const readyText = cleanText(
    article.plain_text ||
    article.plainText ||
    article.text
  );

  let body = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();

  if ((!body || body === title) && readyText) {
    body = title && !readyText.startsWith(title)
      ? `${title}\n\n${readyText}`
      : readyText;
  }

  if ((!body || body === title) && preview && preview !== title) {
    body = title ? `${title}\n\n${preview}` : preview;
  }

  return body || null;
}

function fxMedia(s) {
  const mediaItems =
    Array.isArray(s?.media?.all) ? s.media.all :
    Array.isArray(s?.media) ? s.media :
    Array.isArray(s?.media?.photos) ? s.media.photos :
    [];

  return mediaItems.map(m => ({
    type: m.type || null,
    url: m.url || m.thumbnail_url || m.media_url_https || null,
    alt_text: m.alt_text || m.altText || null
  })).filter(x => x.url);
}

function fxQuote(s) {
  const q = s?.quote || s?.quoted_tweet || s?.quotedTweet;
  if (!q || !q.text) return null;

  const handle = normaliseHandle(
    q?.author?.screen_name ||
    q?.author?.username ||
    q?.author?.handle
  );

  return {
    id: q.id ? String(q.id) : null,
    url: q.url || (q.id ? canonicalUrl(String(q.id), handle) : null),
    author: {
      name: q?.author?.name || q?.author?.display_name || null,
      handle
    },
    text: cleanText(q.text),
    created_at: q.created_at || q.created || null
  };
}

export function normaliseFxTwitter(raw, requestedId) {
  // FxTwitter has used both `tweet` and `status` as the payload key.
  const s = raw?.tweet || raw?.status;
  if (!s || typeof s !== "object") {
    throw new Error("FxTwitter returned no usable post");
  }

  const article = s.article || raw?.article || null;
  const articleText = articleToText(article);
  const tweetText = cleanText(s.text);

  if (!tweetText && !articleText) {
    throw new Error("FxTwitter returned no post text or article");
  }

  const handle = normaliseHandle(
    s?.author?.screen_name ||
    s?.author?.username ||
    s?.author?.handle
  );

  const id = String(s.id || requestedId);

  return {
    id,
    url: s.url || canonicalUrl(id, handle),
    author: {
      name: s?.author?.name || s?.author?.display_name || null,
      handle
    },
    text: tweetText,
    created_at: s.created_at || s.created || null,
    article: articleText ? {
      title: cleanText(article?.title) || null,
      text: articleText,
      url: article?.url || article?.canonical_url || article?.canonicalUrl || null
    } : null,
    quoted_post: fxQuote(s),
    media: fxMedia(s),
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

  if (post.article?.text) {
    out.push(post.article.text);
  } else {
    out.push(post.text || "");
  }

  // If an article exists and the tweet has meaningful commentary in addition
  // to a short-link wrapper, preserve that commentary too.
  if (post.article?.text && post.text && !/^https?:\/\/t\.co\/\S+$/i.test(post.text.trim())) {
    out.push("");
    out.push("Post text:");
    out.push(post.text);
  }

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
  if (post.article?.url && post.article.url !== post.url) {
    out.push(`Article: ${post.article.url}`);
  }

  return out.join("\n").trim();
}
