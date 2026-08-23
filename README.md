# savex

Save the text of a public X/Twitter post from the iPhone share sheet without manually selecting text.

## Goal

`X app → Share → Save X Post → clean text + metadata → share/save anywhere`

The project is intentionally small. The backend accepts an X/Twitter status URL, fetches structured post data from public embed-compatible sources, normalises it, and returns plain text or JSON that an iOS Shortcut can pass to Notes, Notion, Files, Mail, Messages, etc.

## What is included

- Cloudflare Worker backend
- X/Twitter URL parsing
- Primary extractor: Twitter/X syndication endpoint
- Fallback extractor: FxTwitter API
- Clean text formatter
- JSON output for future integrations
- CORS support
- Local unit tests using fixtures
- iPhone Shortcut setup instructions

## API

### `GET /?url=<x-post-url>`

Returns formatted plain text.

### `GET /?url=<x-post-url>&format=json`

Returns normalised JSON.

Example JSON:

```json
{
  "id": "1234567890",
  "url": "https://x.com/example/status/1234567890",
  "author": {
    "name": "Example Person",
    "handle": "@example"
  },
  "text": "Example post text",
  "created_at": "2026-08-23T01:23:45.000Z",
  "quoted_post": null,
  "media": []
}
```

## Deploy to Cloudflare Workers

1. Create a Worker in Cloudflare.
2. Replace the default Worker code with `src/worker.js`.
3. Deploy.
4. Copy the resulting `https://....workers.dev` URL.
5. Follow `SHORTCUT.md`.

No X API key is required for the current extraction methods.

## Important limitation

This relies on public, unofficial/embed-compatible endpoints. X can change them without notice. That is why the extractor code is isolated and has a fallback instead of baking one fragile endpoint into the Shortcut itself.

Protected, deleted, age-gated, or otherwise unavailable posts may not be retrievable.
