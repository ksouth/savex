export function parsePostInput(input) {
  if (!input || typeof input !== "string") throw new Error("Missing X/Twitter URL");
  const value = input.trim();

  if (/^\d+$/.test(value)) return { id: value, handle: null };

  let url;
  try { url = new URL(value); }
  catch { throw new Error("Invalid URL"); }

  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const allowed = new Set(["x.com", "twitter.com", "mobile.twitter.com"]);
  if (!allowed.has(host)) throw new Error("URL must be from x.com or twitter.com");

  const match = url.pathname.match(/^\/([^/]+)\/status(?:es)?\/(\d+)/i);
  if (!match) throw new Error("Could not find a post ID in that URL");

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
    author: { name: q?.user?.name || null, handle },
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
    author: { name: raw?.user?.name || null, handle },
    text: cleanText(raw.text),
    created_at: raw.created_at || null,
    article: null,
    quoted_post: quoteFromSyndication(raw),
    media: mediaFromSyndication(raw),
    source: "syndication"
  };
}

function getEntity(entityMap, key) {
  return entityMap?.[String(key)] ?? entityMap?.[key] ?? null;
}

function entityUrl(entity) {
  const data = entity?.data || {};
  return (
    data.url ||
    data.href ||
    data.link ||
    data.expanded_url ||
    data.expandedUrl ||
    data?.link_data?.url ||
    data?.linkData?.url ||
    null
  );
}

function entityImageUrl(entity) {
  const data = entity?.data || {};
  return (
    data.media_url_https ||
    data.media_url ||
    data.image_url ||
    data.imageUrl ||
    data.url ||
    data.original_url ||
    data.originalUrl ||
    data?.media?.url ||
    data?.image?.url ||
    null
  );
}

function markdownEscapeLabel(label) {
  return String(label || "").replace(/\[/g, "\\[").replace(/\]/g, "\\]");
}

function applyInlineMarkdown(text, block, entityMap) {
  if (!text) return "";

  const operations = [];

  for (const r of block?.entityRanges || []) {
    if (!Number.isInteger(r.offset) || !Number.isInteger(r.length)) continue;
    const entity = getEntity(entityMap, r.key);
    const url = entityUrl(entity);
    if (!url) continue;
    operations.push({
      start: r.offset,
      end: r.offset + r.length,
      kind: "link",
      url
    });
  }

  for (const r of block?.inlineStyleRanges || []) {
    if (!Number.isInteger(r.offset) || !Number.isInteger(r.length)) continue;
    const style = String(r.style || "").toUpperCase();
    if (!["BOLD", "ITALIC", "UNDERLINE", "STRIKETHROUGH"].includes(style)) continue;
    operations.push({
      start: r.offset,
      end: r.offset + r.length,
      kind: style.toLowerCase()
    });
  }

  // Create segment boundaries so overlapping formatting can be rendered safely.
  const points = new Set([0, text.length]);
  for (const op of operations) {
    points.add(Math.max(0, Math.min(text.length, op.start)));
    points.add(Math.max(0, Math.min(text.length, op.end)));
  }
  const sorted = [...points].sort((a, b) => a - b);

  let out = "";
  for (let i = 0; i < sorted.length - 1; i++) {
    const start = sorted[i], end = sorted[i + 1];
    if (end <= start) continue;
    let segment = text.slice(start, end);

    const active = operations.filter(op => op.start <= start && op.end >= end);

    const link = active.find(op => op.kind === "link");
    if (link) segment = `[${markdownEscapeLabel(segment)}](${link.url})`;

    if (active.some(op => op.kind === "bold")) segment = `**${segment}**`;
    if (active.some(op => op.kind === "italic")) segment = `*${segment}*`;
    if (active.some(op => op.kind === "strikethrough")) segment = `~~${segment}~~`;
    // Markdown has no reliable underline syntax; preserve the text rather than invent HTML.

    out += segment;
  }

  return out || text;
}

function atomicBlockMarkdown(block, entityMap) {
  const ranges = block?.entityRanges || [];
  for (const r of ranges) {
    const entity = getEntity(entityMap, r.key);
    if (!entity) continue;

    const type = String(entity.type || "").toUpperCase();
    const img = entityImageUrl(entity);
    const data = entity.data || {};
    const alt = data.alt_text || data.altText || data.description || "Embedded image";

    if (img && (type.includes("IMAGE") || type.includes("MEDIA") || type.includes("PHOTO") || !type)) {
      return `![${markdownEscapeLabel(alt)}](${img})`;
    }

    const url = entityUrl(entity);
    if (url) return `[Embedded content](${url})`;
  }
  return "";
}

export function articleToMarkdown(article) {
  if (!article || typeof article !== "object") return null;

  const title = cleanText(article.title);
  const preview = cleanText(article.preview_text || article.previewText);

  const content = article.content || article.content_state || article.contentState || {};
  const blocks =
    Array.isArray(content.blocks) ? content.blocks :
    Array.isArray(article.blocks) ? article.blocks :
    [];
  const entityMap =
    content.entityMap || content.entity_map ||
    article.entityMap || article.entity_map || {};

  const lines = [];
  if (title) lines.push(`# ${title}`);

  let orderedIndex = 0;
  let previousType = null;

  for (const block of blocks) {
    if (!block || typeof block !== "object") continue;

    const type = String(block.type || "unstyled");
    const raw = String(block.text || "");
    let t = applyInlineMarkdown(raw, block, entityMap).trim();

    if (type === "atomic") {
      const atomic = atomicBlockMarkdown(block, entityMap);
      if (atomic) {
        if (lines.length && lines[lines.length - 1] !== "") lines.push("");
        lines.push(atomic);
        lines.push("");
      }
      previousType = type;
      continue;
    }

    if (!t) {
      if (lines.length && lines[lines.length - 1] !== "") lines.push("");
      previousType = type;
      continue;
    }

    if (type === "ordered-list-item") {
      orderedIndex = previousType === "ordered-list-item" ? orderedIndex + 1 : 1;
      t = `${orderedIndex}. ${t}`;
    } else {
      orderedIndex = 0;
      if (type === "unordered-list-item") t = `- ${t}`;
      else if (type === "blockquote") t = t.split("\n").map(x => `> ${x}`).join("\n");
      else if (type === "header-one") t = `# ${t}`;
      else if (type === "header-two") t = `## ${t}`;
      else if (type === "header-three") t = `### ${t}`;
      else if (type === "header-four") t = `#### ${t}`;
      else if (type === "header-five") t = `##### ${t}`;
      else if (type === "header-six") t = `###### ${t}`;
    }

    lines.push(t);

    // Preserve visible paragraph spacing between prose-like blocks.
    if (!["ordered-list-item", "unordered-list-item"].includes(type)) {
      lines.push("");
    }

    previousType = type;
  }

  const readyText = cleanText(article.plain_text || article.plainText || article.text);

  let body = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();

  if ((!body || body === `# ${title}`) && readyText) {
    body = title && !readyText.startsWith(title)
      ? `# ${title}\n\n${readyText}`
      : readyText;
  }

  if ((!body || body === `# ${title}`) && preview && preview !== title) {
    body = title ? `# ${title}\n\n${preview}` : preview;
  }

  return body || null;
}

// Backwards-compatible name used by previous tests/versions.
export function articleToText(article) {
  return articleToMarkdown(article);
}

function fxMedia(s) {
  const pools = [
    ...(Array.isArray(s?.media?.all) ? s.media.all : []),
    ...(Array.isArray(s?.media?.photos) ? s.media.photos : []),
    ...(Array.isArray(s?.media?.videos) ? s.media.videos : []),
    ...(Array.isArray(s?.media) ? s.media : [])
  ];

  const seen = new Set();
  return pools.map(m => ({
    type: m.type || null,
    url:
      m.url ||
      m.thumbnail_url ||
      m.media_url_https ||
      m.media_url ||
      m.original_url ||
      null,
    alt_text: m.alt_text || m.altText || null
  })).filter(x => {
    if (!x.url || seen.has(x.url)) return false;
    seen.add(x.url);
    return true;
  });
}

function fxQuote(s) {
  const q = s?.quote || s?.quoted_tweet || s?.quotedTweet;
  if (!q || !q.text) return null;

  const handle = normaliseHandle(
    q?.author?.screen_name || q?.author?.username || q?.author?.handle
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
  const s = raw?.tweet || raw?.status;
  if (!s || typeof s !== "object") throw new Error("FxTwitter returned no usable post");

  const article = s.article || raw?.article || null;
  const articleMarkdown = articleToMarkdown(article);
  const tweetText = cleanText(s.text);

  if (!tweetText && !articleMarkdown) throw new Error("FxTwitter returned no post text or article");

  const handle = normaliseHandle(
    s?.author?.screen_name || s?.author?.username || s?.author?.handle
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
    article: articleMarkdown ? {
      title: cleanText(article?.title) || null,
      markdown: articleMarkdown,
      text: articleMarkdown,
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

  if (post.article?.markdown || post.article?.text) {
    out.push(post.article.markdown || post.article.text);
  } else {
    out.push(post.text || "");
  }

  if ((post.article?.markdown || post.article?.text) &&
      post.text &&
      !/^https?:\/\/t\.co\/\S+$/i.test(post.text.trim())) {
    out.push("");
    out.push("## Post text");
    out.push("");
    out.push(post.text);
  }

  if (post.quoted_post) {
    const q = post.quoted_post;
    out.push("");
    out.push("## Quoted post");
    out.push("");
    const qByline = [q.author?.name, q.author?.handle ? `(${q.author.handle})` : null]
      .filter(Boolean).join(" ");
    if (qByline) out.push(qByline);
    out.push(q.text || "");
    if (q.url) out.push(q.url);
  }

  if (post.media?.length) {
    out.push("");
    out.push("## Media");
    out.push("");
    for (const item of post.media) {
      if ((item.type || "").toLowerCase().includes("photo") ||
          (item.type || "").toLowerCase().includes("image")) {
        out.push(`![${markdownEscapeLabel(item.alt_text || "Image")}](${item.url})`);
      } else {
        out.push(item.alt_text ? `[${markdownEscapeLabel(item.alt_text)}](${item.url})` : item.url);
      }
    }
  }

  out.push("");
  out.push(`Source: ${post.url}`);
  if (post.article?.url && post.article.url !== post.url) {
    out.push(`Article: ${post.article.url}`);
  }

  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
