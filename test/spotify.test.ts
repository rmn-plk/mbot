// Unit tests for resolveSpotify: globalThis.fetch is mocked, no network.
// Run from mbot/: node --import tsx --test test/spotify.test.ts

import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveSpotify } from "../src/spotify.js";

function embedHtml(entity: unknown): string {
  const data = { props: { pageProps: { state: { data: { entity } } } } };
  return `<!doctype html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(data)}</script></html>`;
}

function mockFetch(status: number, body: string): { urls: string[]; restore: () => void } {
  const urls: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    urls.push(String(input));
    return { ok: status < 400, status, text: async () => body } as Response;
  }) as typeof fetch;
  return { urls, restore: () => (globalThis.fetch = original) };
}

async function expectReject(promise: Promise<unknown>, pattern: RegExp): Promise<void> {
  await assert.rejects(promise, (e: unknown) => e instanceof Error && pattern.test(e.message));
}

test("single track with artists array", async () => {
  const mock = mockFetch(
    200,
    embedHtml({ name: "Never Gonna Give You Up", artists: [{ name: "Rick Astley" }] }),
  );
  try {
    const r = await resolveSpotify("https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT");
    assert.equal(r.kind, "track");
    assert.equal(r.title, "Never Gonna Give You Up");
    assert.deepEqual(r.tracks, [{ title: "Never Gonna Give You Up", performer: "Rick Astley" }]);
    assert.equal(r.truncated, false);
    assert.equal(mock.urls[0], "https://open.spotify.com/embed/track/4cOdK2wGLETKBW3PvgPWqT");
  } finally {
    mock.restore();
  }
});

test("album becomes playlist, order preserved", async () => {
  const mock = mockFetch(
    200,
    embedHtml({
      name: "Some Album",
      trackList: [
        { title: "First", subtitle: "A" },
        { title: "Second", subtitle: "B" },
      ],
    }),
  );
  try {
    const r = await resolveSpotify("https://open.spotify.com/album/4cOdK2wGLETKBW3PvgPWqT");
    assert.equal(r.kind, "playlist");
    assert.equal(r.title, "Some Album");
    assert.deepEqual(
      r.tracks.map((t) => `${t.title} — ${t.performer}`),
      ["First — A", "Second — B"],
    );
    assert.equal(r.truncated, false);
  } finally {
    mock.restore();
  }
});

test("intl- segment and query params are stripped", async () => {
  const mock = mockFetch(
    200,
    embedHtml({ name: "PL", trackList: [{ title: "T", subtitle: "A" }] }),
  );
  try {
    await resolveSpotify("https://open.spotify.com/intl-de/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc");
    assert.equal(mock.urls[0], "https://open.spotify.com/embed/playlist/37i9dQZF1DXcBWIGoYBM5M");
  } finally {
    mock.restore();
  }
});

test("31 items -> first 30 and truncated", async () => {
  const trackList = Array.from({ length: 31 }, (_, i) => ({ title: `T${i + 1}`, subtitle: "A" }));
  const mock = mockFetch(200, embedHtml({ name: "Big List", trackList }));
  try {
    const r = await resolveSpotify("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M");
    assert.equal(r.kind, "playlist");
    assert.equal(r.tracks.length, 30);
    assert.equal(r.tracks[0].title, "T1");
    assert.equal(r.tracks[29].title, "T30");
    assert.equal(r.truncated, true);
  } finally {
    mock.restore();
  }
});

test("unavailable page (404)", async () => {
  const mock = mockFetch(404, "Not Found");
  try {
    await expectReject(
      resolveSpotify("https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT"),
      /unavailable or private/,
    );
  } finally {
    mock.restore();
  }
});

test("empty list", async () => {
  const mock = mockFetch(200, embedHtml({ name: "Empty", trackList: [] }));
  try {
    await expectReject(
      resolveSpotify("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M"),
      /empty/,
    );
  } finally {
    mock.restore();
  }
});

test("broken JSON", async () => {
  const mock = mockFetch(200, `<script id="__NEXT_DATA__" type="application/json">{invalid</script>`);
  try {
    await expectReject(
      resolveSpotify("https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT"),
      /broken JSON/,
    );
  } finally {
    mock.restore();
  }
});

test("track without performer", async () => {
  const mock = mockFetch(200, embedHtml({ name: "Orphan", trackList: [{ title: "No artist" }] }));
  try {
    await expectReject(
      resolveSpotify("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M"),
      /missing title or performer/,
    );
  } finally {
    mock.restore();
  }
});

test("foreign host and unsupported type are rejected without fetch", async () => {
  const mock = mockFetch(200, embedHtml({ name: "x" }));
  try {
    await expectReject(
      resolveSpotify("https://example.com/track/4cOdK2wGLETKBW3PvgPWqT"),
      /Not a Spotify link/,
    );
    await expectReject(
      resolveSpotify("https://open.spotify.com/user/someuser"),
      /Unsupported Spotify link type/,
    );
    await expectReject(
      resolveSpotify("https://open.spotify.com/episode/short"),
      /Unsupported Spotify link type/,
    );
    assert.equal(mock.urls.length, 0);
  } finally {
    mock.restore();
  }
});
