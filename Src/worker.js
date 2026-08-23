
import {
  parsePostInput,
  normaliseV1,
  normaliseV2,
  mergePost,
  formatPost
} from "./core.js";
import { archivePostToGitHub } from "./archive.js";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type"
};

function responseJson(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      ...CORS,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

function responseText(data, status = 200) {
  return new Response(data, {
    status,
    headers: {
      ...CORS,
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

async function fetchJson(url) {
  const r = await fetch(url, {
    headers: {
      "Accept": "application/json",
      "User-Agent": "savex/0.6 (+https://github.com/ksouth/savex)"
    }
  });
  if (!r.ok) throw new Error(`${url} -> HTTP ${r.status}`);
  return r.json();
}

async function fetchV1(id, handle) {
  const path = handle
    ? `${encodeURIComponent(handle)}/status/${encodeURIComponent(id)}`
    : `status/${encodeURIComponent(id)}`;
  return fetchJson(`https://api.fxtwitter.com/${path}`);
}

async function fetchV2(id) {
  return fetchJson(`https://api.fxtwitter.com/2/status/${encodeURIComponent(id)}`);
}

async function resolvePost(id, handle) {
  const [v1r, v2r] = await Promise.allSettled([fetchV1(id, handle), fetchV2(id)]);
  let v1 = null, v2 = null;
  const errors = [];

  if (v1r.status === "fulfilled") {
    try { v1 = normaliseV1(v1r.value, id); } catch (e) { errors.push(String(e.message || e)); }
  } else errors.push(String(v1r.reason?.message || v1r.reason));

  if (v2r.status === "fulfilled") {
    try { v2 = normaliseV2(v2r.value, id); } catch (e) { errors.push(String(e.message || e)); }
  } else errors.push(String(v2r.reason?.message || v2r.reason));

  if (!v1 && !v2) throw new Error(`Could not retrieve post. ${errors.join(" | ")}`);

  return {
    post: mergePost(v1, v2),
    raw: {
      v1: v1r.status === "fulfilled" ? v1r.value : { error: String(v1r.reason) },
      v2: v2r.status === "fulfilled" ? v2r.value : { error: String(v2r.reason) }
    }
  };
}

async function readArchiveInput(request, url) {
  if (request.method === "POST") {
    const type = request.headers.get("content-type") || "";
    if (type.includes("application/json")) {
      const body = await request.json();
      return body.url || body.x_url || body.id || null;
    }
    const body = await request.text();
    return body.trim() || null;
  }
  return url.searchParams.get("url") || url.searchParams.get("id");
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

    try {
      const url = new URL(request.url);

      if (url.pathname === "/health") {
        return responseJson({ ok: true, service: "savex", version: "0.6" });
      }

      if (url.pathname === "/archive") {
        if (!["GET","POST"].includes(request.method)) {
          return responseJson({ error: "method_not_allowed" }, 405);
        }
        const input = await readArchiveInput(request, url);
        const { id, handle } = parsePostInput(input);
        const resolved = await resolvePost(id, handle);
        const result = await archivePostToGitHub(resolved.post, env);
        return responseJson(result);
      }

      if (request.method !== "GET") {
        return responseJson({ error: "method_not_allowed" }, 405);
      }

      const input = url.searchParams.get("url") || url.searchParams.get("id");
      const { id, handle } = parsePostInput(input);
      const resolved = await resolvePost(id, handle);

      if (url.searchParams.get("debug") === "1") return responseJson(resolved.raw);
      if (url.searchParams.get("format") === "json") return responseJson(resolved.post);
      return responseText(formatPost(resolved.post));
    } catch (err) {
      return responseJson({
        error: "savex_error",
        message: String(err?.message || err)
      }, 400);
    }
  }
};
