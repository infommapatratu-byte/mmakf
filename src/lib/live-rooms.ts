// Where a live class happens (drizzle/0092): on YouTube — the federation's
// broadcast, or an instructor's own channel, which plays on /live by itself the
// moment it goes live — or on Zoom, Google Meet or another meeting service,
// whose link opens for the class's learners at the start time.
//
// Pure functions: the office form, the API, the cron and /live share them.

export type LivePlatform = 'youtube' | 'zoom' | 'meet' | 'other';

export const PLATFORM_LABEL: Record<LivePlatform, string> = {
  youtube: 'YouTube',
  zoom: 'Zoom',
  meet: 'Google Meet',
  other: 'the meeting link',
};

/** The room opens this long before the start, so people can join a little early. */
export const OPEN_EARLY_MINUTES = 10;
/** And stays open this long when no duration was given. */
export const DEFAULT_DURATION_MINUTES = 90;

export class LiveRoomError extends Error {
  constructor(message: string) { super(message); this.name = 'LiveRoomError'; }
}

const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;

/** "UC…", or a channel link containing /channel/UC…; a handle (@name) cannot be resolved without YouTube's API. */
export function youtubeChannelId(input: unknown): string | null {
  const v = String(input ?? '').trim();
  if (!v) return null;
  if (CHANNEL_ID.test(v)) return v;
  const m = /youtube\.com\/channel\/(UC[A-Za-z0-9_-]{22})/.exec(v);
  if (m) return m[1];
  throw new LiveRoomError('Give the YouTube channel as its ID (it starts with UC) or a link containing /channel/UC…. On YouTube: Settings → Advanced settings → Channel ID.');
}

/** A meeting link checked against the platform: https, and the platform's own address for Zoom and Meet. */
export function joinUrlFor(platform: LivePlatform, input: unknown): string | null {
  const v = String(input ?? '').trim();
  if (!v) return null;
  let u: URL;
  try { u = new URL(v); } catch { throw new LiveRoomError('That meeting link is not a web address.'); }
  if (u.protocol !== 'https:') throw new LiveRoomError('The meeting link must start with https://');
  const host = u.hostname.toLowerCase();
  if (platform === 'zoom' && !(host === 'zoom.us' || host.endsWith('.zoom.us'))) throw new LiveRoomError('A Zoom link is on zoom.us (for example https://us06web.zoom.us/j/…).');
  if (platform === 'meet' && host !== 'meet.google.com') throw new LiveRoomError('A Google Meet link is on meet.google.com.');
  return u.toString().slice(0, 500);
}

export interface RoomInput { platform?: unknown; joinUrl?: unknown; youtubeChannel?: unknown; durationMinutes?: unknown }
export interface Room { platform: LivePlatform; joinUrl: string | null; youtubeChannelId: string | null; durationMinutes: number | null }

/** Check what the office typed. A Zoom or Meet class needs its link; a YouTube class may name a channel. */
export function parseRoom(input: RoomInput): Room {
  const platform = (['youtube', 'zoom', 'meet', 'other'].includes(String(input.platform)) ? String(input.platform) : 'youtube') as LivePlatform;
  const joinUrl = platform === 'youtube' ? null : joinUrlFor(platform, input.joinUrl);
  if (platform !== 'youtube' && !joinUrl) throw new LiveRoomError(`A class on ${PLATFORM_LABEL[platform]} needs its meeting link.`);
  const channel = platform === 'youtube' ? youtubeChannelId(input.youtubeChannel) : null;
  const d = Number(input.durationMinutes);
  const durationMinutes = Number.isInteger(d) && d > 0 && d <= 600 ? d : null;
  return { platform, joinUrl, youtubeChannelId: channel, durationMinutes };
}

/** What plays inside /live: the federation's broadcast, else the instructor channel's live stream. */
export function embedFor(c: { videoId?: string | null; youtubeChannelId?: string | null }): string | null {
  if (c.videoId) return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(c.videoId)}?autoplay=1&rel=0`;
  if (c.youtubeChannelId && CHANNEL_ID.test(c.youtubeChannelId)) return `https://www.youtube.com/embed/live_stream?channel=${c.youtubeChannelId}&autoplay=1`;
  return null;
}

/** Whether a class with a room of its own is open at `now`. */
export function roomOpen(c: { scheduledStartAt?: Date | string | null; durationMinutes?: number | null }, now: Date = new Date()): boolean {
  if (!c.scheduledStartAt) return false;
  const start = new Date(c.scheduledStartAt).getTime();
  const end = start + (c.durationMinutes ?? DEFAULT_DURATION_MINUTES) * 60_000;
  return now.getTime() >= start - OPEN_EARLY_MINUTES * 60_000 && now.getTime() < end;
}
