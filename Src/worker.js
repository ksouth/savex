import {
  parsePostInput,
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

async function fetchFxTwitter(id, handle) {
  const path = handle
    ? `${encodeURIComponent(handle)}/status/${encodeURIComponent(id)}`
    : `status/${encodeURIComponent(id)}`;

  const r = await fetch(`https://api.fxtwitter.com/${path}`, {
    headers: {
      "Accept": "application/json",
      "User-Agent": "savex/0.2 (+https://github.com/ksouth/savex)"
    }
  });

  if (!r.ok) throw new Error(`FxTwitter HTTP ${r.status}`);
  return normaliseFxTwitter(await r.json(), id);
}

async function fetchSyndication(id) {
  const token = ((Number(id) / 1e15) * Math.PI)
    .toString(36)
    .replace(/(0+|\.)/g, "");

  const upstream =
    `https://cdn.syndication.twimg.com/tweet-result?id=${encodeURIComponent(id)}&token=${encodeURIComponent(token)}&lang=en`;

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

async function resolvePost(id, handle) {
  const errors = [];

  // FxTwitter first because it exposes full X Article content; X's
  // syndication endpoint often represents an Article as only a t.co link.
  try {
    return await fetchFxTwitter(id, handle);
  } catch (err) {
    errors.push(String(err?.message || err));
  }

  try {
    return await fetchSyndication(id);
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
        return json({ ok: true, service: "savex", version: "0.2" });
      }

      const input = url.searchParams.get("url") || url.searchParams.get("id");
      const { id, handle } = parsePostInput(input);
      const post = await resolvePost(id, handle);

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
