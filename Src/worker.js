import {
  extractStatusId,
  normaliseSyndication,
  normaliseFxTwitter,
  formatPost
} from "./core.js";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type"
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      ...CORS,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

function text(data, status = 200) {
  return new Response(data, {
    status,
    headers: {
      ...CORS,
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

async function fetchSyndication(id) {
  const upstream =
    `https://cdn.syndication.twimg.com/tweet-result?id=${encodeURIComponent(id)}&token=0&lang=en`;

  const r = await fetch(upstream, {
    headers: {
      "Accept": "application/json",
      "User-Agent": "Mozilla/5.0",
      "Referer": "https://platform.twitter.com/"
    }
  });

  if (!r.ok) throw new Error(`Syndication HTTP ${r.status}`);
  return normaliseSyndication(await r.json(), id);
}

async function fetchFxTwitter(id) {
  const r = await fetch(`https://api.fxtwitter.com/status/${encodeURIComponent(id)}`, {
    headers: { "Accept": "application/json" }
  });

  if (!r.ok) throw new Error(`FxTwitter HTTP ${r.status}`);
  return normaliseFxTwitter(await r.json(), id);
}

async function resolvePost(id) {
  const errors = [];

  try {
    return await fetchSyndication(id);
  } catch (err) {
    errors.push(String(err?.message || err));
  }

  try {
    return await fetchFxTwitter(id);
  } catch (err) {
    errors.push(String(err?.message || err));
  }

  throw new Error(`Could not retrieve post. ${errors.join(" | ")}`);
}

export default {
  async fetch(request) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS });
    }

    if (request.method !== "GET") {
      return json({ error: "method_not_allowed" }, 405);
    }

    try {
      const url = new URL(request.url);

      if (url.pathname === "/health") {
        return json({ ok: true, service: "savex" });
      }

      const input = url.searchParams.get("url") || url.searchParams.get("id");
      const id = extractStatusId(input);
      const post = await resolvePost(id);

      if (url.searchParams.get("format") === "json") {
        return json(post);
      }

      return text(formatPost(post));
    } catch (err) {
      return json({
        error: "savex_error",
        message: String(err?.message || err)
      }, 400);
    }
  }
};
