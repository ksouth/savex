
import { formatPost } from "./core.js";

export function slugifyTitle(post, maxWords = 10, maxChars = 80) {
  const source =
    post?.article?.title ||
    post?.article?.markdown?.replace(/^#\s+([^\n]+).*$/s, "$1") ||
    post?.text ||
    "x-post";

  let words = String(source)
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/[@#]/g, " ")
    .replace(/[^\p{L}\p{N}\s'-]/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, maxWords);

  let slug = words.join("-")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");

  if (!slug) slug = "x-post";
  if (slug.length > maxChars) slug = slug.slice(0, maxChars).replace(/-+$/,"");
  return slug;
}

export function shortId(id, len = 5) {
  const s = String(id || "");
  return s.slice(-len) || "post";
}

export function archiveFilename(post) {
  return `${slugifyTitle(post)}-${shortId(post?.id)}.md`;
}

export function yearForPost(post) {
  const d = post?.created_at ? new Date(post.created_at) : new Date();
  return Number.isFinite(d.getTime()) ? String(d.getUTCFullYear()) : String(new Date().getUTCFullYear());
}

export function extensionFromContentType(type, url = "") {
  const t = String(type || "").toLowerCase();
  if (t.includes("image/jpeg")) return "jpg";
  if (t.includes("image/png")) return "png";
  if (t.includes("image/webp")) return "webp";
  if (t.includes("image/gif")) return "gif";
  if (t.includes("video/mp4")) return "mp4";
  const m = String(url).match(/\.([a-z0-9]{2,5})(?:[?#]|$)/i);
  return m ? m[1].toLowerCase().replace("jpeg","jpg") : "bin";
}

export function bytesToBase64(uint8) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < uint8.length; i += chunk) {
    binary += String.fromCharCode(...uint8.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function replaceRemoteMediaWithLocal(markdown, replacements) {
  let out = String(markdown || "");
  for (const { remote, relative } of replacements) {
    if (!remote || !relative) continue;
    out = out.split(remote).join(relative);
  }
  return out;
}

export function buildArchiveMarkdown(post, mediaRecords = []) {
  let body = formatPost(post);

  const replacements = mediaRecords.map(m => ({
    remote: m.source_url,
    relative: `../../media/${m.filename}`
  }));
  body = replaceRemoteMediaWithLocal(body, replacements);

  const yamlMedia = mediaRecords.length
    ? "\nmedia:\n" + mediaRecords.map(m =>
        `  - file: "${m.filename}"\n    source: "${m.source_url.replace(/"/g, '\\"')}"`
      ).join("\n")
    : "";

  const frontmatter = [
    "---",
    `x_post_id: "${String(post.id || "").replace(/"/g, '\\"')}"`,
    `author: "${String(post.author?.name || "").replace(/"/g, '\\"')}"`,
    `handle: "${String(post.author?.handle || "").replace(/"/g, '\\"')}"`,
    `date: "${String(post.created_at || "").replace(/"/g, '\\"')}"`,
    `source: "${String(post.url || "").replace(/"/g, '\\"')}"`,
    yamlMedia.trimEnd(),
    "---"
  ].filter(Boolean).join("\n");

  return `${frontmatter}\n\n${body}\n`;
}

export async function githubGetFile({ token, repo, branch = "main", path }) {
  const r = await fetch(`https://api.github.com/repos/${repo}/contents/${encodeURIComponent(path).replace(/%2F/g, "/")}?ref=${encodeURIComponent(branch)}`, {
    headers: {
      "Accept": "application/vnd.github+json",
      "Authorization": `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "savex-worker"
    }
  });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`GitHub read ${path}: HTTP ${r.status}`);
  return r.json();
}

export async function githubPutFile({ token, repo, branch = "main", path, contentBase64, message, sha = null }) {
  const payload = {
    message,
    content: contentBase64,
    branch
  };
  if (sha) payload.sha = sha;

  const r = await fetch(`https://api.github.com/repos/${repo}/contents/${encodeURIComponent(path).replace(/%2F/g, "/")}`, {
    method: "PUT",
    headers: {
      "Accept": "application/vnd.github+json",
      "Authorization": `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json",
      "User-Agent": "savex-worker"
    },
    body: JSON.stringify(payload)
  });

  if (!r.ok) {
    const detail = await r.text().catch(() => "");
    throw new Error(`GitHub write ${path}: HTTP ${r.status}${detail ? ` — ${detail.slice(0,250)}` : ""}`);
  }
  return r.json();
}

export async function downloadMedia(url) {
  const r = await fetch(url, {
    redirect: "follow",
    headers: {
      "Accept": "image/*,video/*;q=0.8,*/*;q=0.5",
      "User-Agent": "Mozilla/5.0 savex/0.6"
    }
  });

  if (!r.ok) throw new Error(`Media download failed: HTTP ${r.status} ${url}`);

  const type = r.headers.get("content-type") || "";
  if (!/^image\//i.test(type) && !/^video\//i.test(type)) {
    throw new Error(`Media download returned ${type || "unknown content type"} for ${url}`);
  }

  const data = new Uint8Array(await r.arrayBuffer());
  if (!data.length) throw new Error(`Media download returned an empty file: ${url}`);

  return {
    bytes: data,
    content_type: type,
    size: data.length,
    final_url: r.url || url
  };
}

export async function archivePostToGitHub(post, env) {
  const token = env.GITHUB_TOKEN;
  const repo = env.GITHUB_REPO || "ksouth/savex";
  const branch = env.GITHUB_BRANCH || "main";

  if (!token) throw new Error("GITHUB_TOKEN Worker secret is not configured");

  const mediaUrls = [...new Set((post.media || []).filter(Boolean))];
  const mediaRecords = [];
  const baseId = String(post.id || "post");

  for (let i = 0; i < mediaUrls.length; i++) {
    const source_url = mediaUrls[i];
    const downloaded = await downloadMedia(source_url);
    const ext = extensionFromContentType(downloaded.content_type, source_url);
    const filename = `${baseId}-${String(i + 1).padStart(2,"0")}.${ext}`;
    const path = `media/${filename}`;

    const existing = await githubGetFile({ token, repo, branch, path });
    await githubPutFile({
      token, repo, branch, path,
      contentBase64: bytesToBase64(downloaded.bytes),
      message: `Archive media for X post ${baseId}`,
      sha: existing?.sha || null
    });

    mediaRecords.push({
      filename,
      source_url,
      content_type: downloaded.content_type,
      size: downloaded.size
    });
  }

  const filename = archiveFilename(post);
  const year = yearForPost(post);
  let postPath = `posts/${year}/${filename}`;

  // If a different post already owns the same human-readable filename, add a longer suffix.
  const existing = await githubGetFile({ token, repo, branch, path: postPath });
  if (existing && !filename.includes(shortId(post.id, 8))) {
    postPath = `posts/${year}/${slugifyTitle(post)}-${shortId(post.id, 8)}.md`;
  }

  const markdown = buildArchiveMarkdown(post, mediaRecords);
  const current = await githubGetFile({ token, repo, branch, path: postPath });

  const saved = await githubPutFile({
    token, repo, branch, path: postPath,
    contentBase64: btoa(unescape(encodeURIComponent(markdown))),
    message: `Archive @${String(post.author?.handle || "").replace(/^@/,"")} X post ${baseId}`.trim(),
    sha: current?.sha || null
  });

  return {
    ok: true,
    post_path: postPath,
    post_url: saved?.content?.html_url || `https://github.com/${repo}/blob/${branch}/${postPath}`,
    media: mediaRecords.map(m => ({
      ...m,
      path: `media/${m.filename}`,
      github_url: `https://github.com/${repo}/blob/${branch}/media/${m.filename}`
    }))
  };
}
