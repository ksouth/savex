
export function parsePostInput(input) {
  if (!input || typeof input !== "string") throw new Error("Missing X/Twitter URL");
  const value = input.trim();
  if (/^\d+$/.test(value)) return { id: value, handle: null };

  let url;
  try { url = new URL(value); } catch { throw new Error("Invalid URL"); }

  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (!new Set(["x.com", "twitter.com", "mobile.twitter.com"]).has(host)) {
    throw new Error("URL must be from x.com or twitter.com");
  }

  const match = url.pathname.match(/^\/([^/]+)\/status(?:es)?\/(\d+)/i);
  if (!match) throw new Error("Could not find a post ID in that URL");
  return { id: match[2], handle: match[1] };
}

export function canonicalUrl(id, handle) {
  const username = (handle || "i").replace(/^@/, "");
  return `https://x.com/${username}/status/${id}`;
}

function cleanText(text) {
  return String(text ?? "").replace(/\r\n/g, "\n").trim();
}

function normHandle(handle) {
  if (!handle) return null;
  return handle.startsWith("@") ? handle : `@${handle}`;
}

function esc(s) {
  return String(s ?? "").replace(/\[/g, "\\[").replace(/\]/g, "\\]");
}

function isUrl(v) {
  return typeof v === "string" && /^https?:\/\//i.test(v);
}

function pushUnique(arr, value) {
  if (!value) return;
  if (!arr.includes(value)) arr.push(value);
}

/**
 * FxTwitter v2 uses UTF-16 indices, matching JS string slicing.
 * Applies URL/bold/italic facets to a string.
 */
export function applyFacets(text, facets = []) {
  text = String(text ?? "");
  if (!text || !Array.isArray(facets) || !facets.length) return text;

  const ops = [];
  for (const f of facets) {
    if (!Array.isArray(f?.indices) || f.indices.length < 2) continue;
    const [start, end] = f.indices.map(Number);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    const type = String(f.type || "").toLowerCase();

    if (type === "url") {
      const url = [f.replacement, f.original, f.url, f.href]
        .find(v => isUrl(v));
      if (url) ops.push({ start, end, kind: "url", url, display: f.display || null });
    } else if (["bold", "italic", "strikethrough"].includes(type)) {
      ops.push({ start, end, kind: type });
    }
  }

  const points = new Set([0, text.length]);
  for (const op of ops) {
    points.add(Math.max(0, Math.min(text.length, op.start)));
    points.add(Math.max(0, Math.min(text.length, op.end)));
  }
  const bounds = [...points].sort((a,b) => a-b);

  let out = "";
  for (let i = 0; i < bounds.length - 1; i++) {
    const start = bounds[i], end = bounds[i+1];
    if (end <= start) continue;
    let seg = text.slice(start, end);
    const active = ops.filter(op => op.start <= start && op.end >= end);

    const link = active.find(op => op.kind === "url");
    if (link) seg = `[${esc(link.display || seg)}](${link.url})`;
    if (active.some(op => op.kind === "bold")) seg = `**${seg}**`;
    if (active.some(op => op.kind === "italic")) seg = `*${seg}*`;
    if (active.some(op => op.kind === "strikethrough")) seg = `~~${seg}~~`;
    out += seg;
  }

  return out || text;
}

function entityFromMap(entityMap, key) {
  if (!entityMap) return null;

  // FxTwitter's live X Article payload currently exposes entityMap as:
  // [{ key: "0", value: { type: "LINK", data: { url: "..." } } }, ...]
  if (Array.isArray(entityMap)) {
    const found = entityMap.find(entry => String(entry?.key) === String(key));
    return found?.value ?? found ?? null;
  }

  // Older / standard Draft.js shape:
  // { "0": { type: "LINK", data: { url: "..." } }, ... }
  return entityMap?.[String(key)] ?? entityMap?.[key] ?? null;
}

function entityUrl(entity) {
  const d = entity?.data || {};
  return [
    d.url, d.href, d.link, d.expanded_url, d.expandedUrl,
    d?.link_data?.url, d?.linkData?.url
  ].find(isUrl) || null;
}

function renderDraftBlock(block, entityMap, orderedIndex) {
  const type = String(block?.type || "unstyled");
  const raw = String(block?.text || "");

  // Prefer v2-style facets if they happen to be attached to the block.
  let body = applyFacets(raw, block?.facets || block?.raw_text?.facets || []);

  // Then apply old Draft.js entityRanges.
  if (Array.isArray(block?.entityRanges) && block.entityRanges.length) {
    const reps = [];
    for (const r of block.entityRanges) {
      const entity = entityFromMap(entityMap, r.key);
      const url = entityUrl(entity);
      if (!url || !Number.isInteger(r.offset) || !Number.isInteger(r.length)) continue;
      reps.push({ start: r.offset, end: r.offset + r.length, url });
    }
    reps.sort((a,b) => b.start-a.start);
    for (const r of reps) {
      const label = body.slice(r.start, r.end);
      body = body.slice(0,r.start) + `[${esc(label)}](${r.url})` + body.slice(r.end);
    }
  }

  // Draft.js inline styles.
  const styles = [...(block?.inlineStyleRanges || [])].sort((a,b) => b.offset-a.offset);
  for (const r of styles) {
    if (!Number.isInteger(r.offset) || !Number.isInteger(r.length)) continue;
    const style = String(r.style || "").toUpperCase();
    let a = r.offset, b = r.offset + r.length;
    const part = body.slice(a,b);
    if (!part) continue;
    let wrapped = part;
    if (style === "BOLD") wrapped = `**${part}**`;
    else if (style === "ITALIC") wrapped = `*${part}*`;
    else if (style === "STRIKETHROUGH") wrapped = `~~${part}~~`;
    body = body.slice(0,a) + wrapped + body.slice(b);
  }

  body = body.trim();
  if (!body) return { text: "", orderedIndex };

  if (type === "header-one") body = `# ${body}`;
  else if (type === "header-two") body = `## ${body}`;
  else if (type === "header-three") body = `### ${body}`;
  else if (type === "header-four") body = `#### ${body}`;
  else if (type === "blockquote") body = body.split("\n").map(x => `> ${x}`).join("\n");
  else if (type === "unordered-list-item") body = `- ${body}`;
  else if (type === "ordered-list-item") {
    orderedIndex += 1;
    body = `${orderedIndex}. ${body}`;
  } else {
    orderedIndex = 0;
  }

  return { text: body, orderedIndex };
}

function walk(obj, visit, seen = new Set()) {
  if (!obj || typeof obj !== "object" || seen.has(obj)) return;
  seen.add(obj);
  visit(obj);
  if (Array.isArray(obj)) {
    for (const v of obj) walk(v, visit, seen);
  } else {
    for (const v of Object.values(obj)) walk(v, visit, seen);
  }
}

export function collectUrlsAndMedia(obj) {
  const links = [];
  const media = [];

  walk(obj, node => {
    // Facets: collect exact URL targets.
    if (Array.isArray(node.facets)) {
      for (const f of node.facets) {
        if (String(f?.type || "").toLowerCase() === "url") {
          const u = [f.replacement, f.original, f.url, f.href].find(isUrl);
          pushUnique(links, u);
        }
      }
    }

    // Known direct image/video keys.
    const mediaCandidates = [
      node.original_img_url,
      node.media_url_https,
      node.media_url,
      node.thumbnail_url,
      node.transcode_url
    ].filter(isUrl);

    for (const u of mediaCandidates) {
      if (/\.(?:jpg|jpeg|png|webp|gif|mp4)(?:\?|$)/i.test(u) ||
          /pbs\.twimg\.com|video\.twimg\.com/i.test(u)) {
        pushUnique(media, u);
      }
    }

    // Generic URLs: exclude source/status links later if needed.
    for (const [k,v] of Object.entries(node)) {
      if (!isUrl(v)) continue;
      if (/url|href|link/i.test(k)) pushUnique(links, v);
    }
  });

  return { links, media };
}

export function renderArticle(article) {
  if (!article || typeof article !== "object") return null;

  const title = cleanText(article.title);
  const content = article.content || article.content_state || article.contentState || {};
  const blocks = Array.isArray(content.blocks) ? content.blocks :
                 Array.isArray(article.blocks) ? article.blocks : [];
  const entityMap = content.entityMap || content.entity_map ||
                    article.entityMap || article.entity_map || {};

  const lines = [];
  if (title) lines.push(`# ${title}`, "");

  let orderedIndex = 0;
  for (const block of blocks) {
    if (!block || typeof block !== "object") continue;

    const type = String(block.type || "unstyled");
    if (type === "atomic") {
      // Keep atomic spacing; media itself is appended from recursive metadata collection.
      if (lines.length && lines[lines.length-1] !== "") lines.push("");
      continue;
    }

    const rendered = renderDraftBlock(block, entityMap,
      type === "ordered-list-item" ? orderedIndex : 0);
    orderedIndex = type === "ordered-list-item" ? rendered.orderedIndex : 0;
    if (!rendered.text) {
      if (lines.length && lines[lines.length-1] !== "") lines.push("");
      continue;
    }

    lines.push(rendered.text);

    if (!["ordered-list-item","unordered-list-item"].includes(type)) lines.push("");
  }

  // Some v2 shapes may expose rich article text as raw_text.
  if (!blocks.length && article.raw_text?.text) {
    lines.push(applyFacets(article.raw_text.text, article.raw_text.facets || []));
  }

  const ready = cleanText(article.plain_text || article.plainText || article.text);
  let md = lines.join("\n").replace(/\n{3,}/g,"\n\n").trim();
  if ((!md || md === `# ${title}`) && ready) {
    md = title && !ready.startsWith(title) ? `# ${title}\n\n${ready}` : ready;
  }

  const extras = collectUrlsAndMedia(article);
  return {
    title: title || null,
    markdown: md || null,
    links: extras.links,
    media: extras.media,
    cover_media: article.cover_media || null,
    url: article.url || article.canonical_url || article.canonicalUrl || null
  };
}

function normalizeAuthor(s) {
  const a = s?.author || {};
  return {
    name: a.name || a.display_name || null,
    handle: normHandle(a.screen_name || a.username || a.handle)
  };
}

export function normaliseV1(raw, requestedId) {
  const s = raw?.tweet || raw?.status;
  if (!s || typeof s !== "object") throw new Error("FxTwitter v1 returned no usable post");

  const id = String(s.id || requestedId);
  const author = normalizeAuthor(s);
  const article = renderArticle(s.article || raw.article || null);
  const discovered = collectUrlsAndMedia(s);

  return {
    id,
    url: s.url || canonicalUrl(id, author.handle),
    author,
    text: cleanText(s.text),
    created_at: s.created_at || s.created || null,
    article,
    links: discovered.links,
    media: discovered.media,
    source: "fxtwitter-v1"
  };
}

export function normaliseV2(raw, requestedId) {
  const s = raw?.status;
  if (!s || typeof s !== "object") throw new Error("FxTwitter v2 returned no usable post");

  const id = String(s.id || requestedId);
  const author = normalizeAuthor(s);
  const article = renderArticle(s.article || null);
  const discovered = collectUrlsAndMedia(s);

  const richText = s.raw_text?.text
    ? applyFacets(s.raw_text.text, s.raw_text.facets || [])
    : cleanText(s.text);

  return {
    id,
    url: s.url || canonicalUrl(id, author.handle),
    author,
    text: cleanText(s.text),
    rich_text: richText,
    created_at: s.created_at || null,
    article,
    links: discovered.links,
    media: discovered.media,
    source: "fxtwitter-v2"
  };
}

export function mergePost(v1, v2) {
  const primary = v2 || v1;
  const article = v1?.article?.markdown ? v1.article : (v2?.article || v1?.article || null);

  const links = [];
  const media = [];
  for (const u of [...(v1?.links || []), ...(v2?.links || []), ...(article?.links || [])]) {
    pushUnique(links, u);
  }
  for (const u of [...(v1?.media || []), ...(v2?.media || []), ...(article?.media || [])]) {
    pushUnique(media, u);
  }

  return {
    id: primary.id,
    url: primary.url,
    author: primary.author?.name ? primary.author : (v1?.author || v2?.author),
    text: primary.text || v1?.text || "",
    rich_text: v2?.rich_text || v1?.text || "",
    created_at: primary.created_at || v1?.created_at || null,
    article,
    links,
    media,
    source: [v1?.source, v2?.source].filter(Boolean).join("+")
  };
}

export function formatPost(post) {
  const out = [];
  const byline = [post.author?.name, post.author?.handle ? `(${post.author.handle})` : null]
    .filter(Boolean).join(" ");
  if (byline) out.push(byline);
  if (post.created_at) out.push(post.created_at);
  if (out.length) out.push("");

  if (post.article?.markdown) {
    out.push(post.article.markdown);
  } else {
    out.push(post.rich_text || post.text || "");
  }

  // Append every discovered link that wasn't already rendered inline.
  const rendered = out.join("\n");
  const extraLinks = (post.links || []).filter(u => u && !rendered.includes(u) && u !== post.url);
  if (extraLinks.length) {
    out.push("", "## Links", "");
    extraLinks.forEach(u => out.push(`- ${u}`));
  }

  const extraMedia = (post.media || []).filter(u => u && !rendered.includes(u));
  if (extraMedia.length) {
    out.push("", "## Media", "");
    extraMedia.forEach((u,i) => {
      if (/pbs\.twimg\.com|\.(?:jpg|jpeg|png|webp|gif)(?:\?|$)/i.test(u)) {
        out.push(`![Image ${i+1}](${u})`);
      } else {
        out.push(`- ${u}`);
      }
    });
  }

  out.push("", `Source: ${post.url}`);
  return out.join("\n").replace(/\n{3,}/g,"\n\n").trim();
}
