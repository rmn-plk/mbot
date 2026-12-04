// Spotify metadata via the public embed page (no Spotify API, no tokens).
// Parses the JSON in <script id="__NEXT_DATA__"> on open.spotify.com/embed/{type}/{id}.
// Unofficial format: if Spotify changes the embed, this throws a clear error.

import { downloadAudio } from "./ytdl.js";
import { sanitize, type DownloadResult } from "./sc.js";

const FETCH_TIMEOUT_MS = 15_000;
const MAX_TRACKS = 30;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export interface SpotifyTrackRef {
  title: string;
  performer: string;
}

export interface SpotifyEntity {
  kind: "track" | "playlist";
  title: string;
  tracks: SpotifyTrackRef[];
  truncated: boolean;
}

const SPOT_RE =
  /^(?:https?:\/\/)?open\.spotify\.com\/(?:intl-[a-zA-Z-]+\/)?(track|album|playlist)\/([A-Za-z0-9]{22})(?:[?#].*)?$/i;

/** Parse an open.spotify.com URL; throw on unsupported types or malformed ids. */
export function parseSpotifyUrl(url: string): { type: "track" | "album" | "playlist"; id: string } {
  const m = url.trim().match(SPOT_RE);
  if (!m) {
    if (/(?:https?:\/\/)?open\.spotify\.com\//i.test(url.trim()))
      throw new Error("Unsupported Spotify link type. Supported: track, album, playlist.");
    throw new Error("Not a Spotify link.");
  }
  return { type: m[1].toLowerCase() as "track" | "album" | "playlist", id: m[2] };
}

function entityJson(html: string): Record<string, unknown> {
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) throw new Error("Spotify embed format changed: no __NEXT_DATA__ script");
  let json: unknown;
  try {
    json = JSON.parse(m[1]);
  } catch {
    throw new Error("Spotify embed format changed: broken JSON");
  }
  // path: props.pageProps.state.data.entity
  let cur: unknown = json;
  for (const key of ["props", "pageProps", "state", "data", "entity"]) {
    if (!(cur && typeof cur === "object" && key in (cur as Record<string, unknown>)))
      throw new Error("Spotify embed format changed: unexpected JSON layout");
    cur = (cur as Record<string, unknown>)[key];
  }
  if (!(cur && typeof cur === "object")) throw new Error("Spotify: object unavailable or private");
  return cur as Record<string, unknown>;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
}

/** Performer: `subtitle` string, else comma-joined names from `artists`. */
function performerOf(rec: Record<string, unknown>): string | null {
  const sub = str(rec.subtitle);
  if (sub) return sub;
  const artists = rec.artists;
  if (Array.isArray(artists)) {
    const names = artists
      .map((a) => (a && typeof a === "object" ? str((a as Record<string, unknown>).name) : null))
      .filter((n): n is string => n !== null);
    if (names.length > 0) return names.join(", ");
  }
  return null;
}

function trackRef(rec: unknown, what: string): SpotifyTrackRef {
  if (!(rec && typeof rec === "object")) throw new Error(`Spotify: ${what} has unexpected format`);
  const obj = rec as Record<string, unknown>;
  const title = str(obj.title) ?? str(obj.name);
  const performer = performerOf(obj);
  if (!title || !performer)
    throw new Error(`Spotify: ${what} is missing title or performer`);
  return { title, performer };
}

async function fetchEmbed(type: string, id: string): Promise<string> {
  // fixed URL built from validated parts — never follow user-supplied paths
  const url = `https://open.spotify.com/embed/${type}/${id}`;
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { "user-agent": UA },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch (e) {
    throw new Error(`Spotify embed unreachable: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!res.ok)
    throw new Error(
      res.status === 404
        ? "Spotify: object unavailable or private"
        : `Spotify embed: HTTP ${res.status}`,
    );
  return res.text();
}

export async function resolveSpotify(url: string): Promise<SpotifyEntity> {
  const { type, id } = parseSpotifyUrl(url);
  const entity = entityJson(await fetchEmbed(type, id));
  const title = str(entity.name) ?? str(entity.title);
  if (!title) throw new Error("Spotify embed format changed: no entity title");

  if (type === "track") {
    const track = trackRef(entity, "track");
    return { kind: "track", title, tracks: [track], truncated: false };
  }

  const list = entity.trackList;
  if (!Array.isArray(list) || list.length === 0) throw new Error("Spotify: list is empty");
  const tracks = list
    .slice(0, MAX_TRACKS)
    .map((t, i) => trackRef(t, `track #${i + 1}`));
  return { kind: "playlist", title, tracks, truncated: list.length > MAX_TRACKS };
}

export async function downloadSpotifyTrack(track: SpotifyTrackRef): Promise<DownloadResult> {
  const res = await downloadAudio(`ytsearch1:${track.performer} ${track.title} official audio`);
  return {
    ...res,
    title: track.title,
    performer: track.performer,
    filename: sanitize(`${track.performer} - ${track.title}`) + ".m4a",
  };
}
