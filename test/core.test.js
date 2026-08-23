import test from "node:test";
import assert from "node:assert/strict";

import {
  extractStatusId,
  normaliseSyndication,
  normaliseFxTwitter,
  formatPost
} from "../src/core.js";

test("extracts ID from x.com URL", () => {
  assert.equal(
    extractStatusId("https://x.com/someone/status/1234567890123456789?s=20"),
    "1234567890123456789"
  );
});

test("extracts ID from twitter.com URL", () => {
  assert.equal(
    extractStatusId("https://twitter.com/someone/status/987654321"),
    "987654321"
  );
});

test("accepts raw numeric status ID", () => {
  assert.equal(extractStatusId("12345"), "12345");
});

test("rejects unrelated domains", () => {
  assert.throws(
    () => extractStatusId("https://example.com/foo/status/123"),
    /x\.com or twitter\.com/
  );
});

test("normalises syndication response", () => {
  const raw = {
    id_str: "123",
    text: "hello world",
    created_at: "2026-08-23T01:00:00.000Z",
    user: { name: "Example", screen_name: "example" },
    mediaDetails: [
      {
        type: "photo",
        media_url_https: "https://pbs.twimg.com/example.jpg",
        ext_alt_text: "alt text"
      }
    ]
  };

  const post = normaliseSyndication(raw, "123");
  assert.equal(post.author.handle, "@example");
  assert.equal(post.text, "hello world");
  assert.equal(post.url, "https://x.com/example/status/123");
  assert.equal(post.media[0].alt_text, "alt text");
});

test("normalises FxTwitter response", () => {
  const raw = {
    status: {
      id: "456",
      text: "fallback text",
      created_at: "2026-08-23T02:00:00.000Z",
      author: { name: "Fallback", screen_name: "fallback" },
      url: "https://x.com/fallback/status/456"
    }
  };

  const post = normaliseFxTwitter(raw, "456");
  assert.equal(post.author.handle, "@fallback");
  assert.equal(post.source, "fxtwitter");
});

test("formats archival text with source", () => {
  const rendered = formatPost({
    url: "https://x.com/example/status/123",
    author: { name: "Example", handle: "@example" },
    text: "This is the post.",
    created_at: "2026-08-23T01:00:00.000Z",
    quoted_post: null,
    media: []
  });

  assert.match(rendered, /Example \(@example\)/);
  assert.match(rendered, /This is the post\./);
  assert.match(rendered, /Source: https:\/\/x\.com\/example\/status\/123/);
});
