// What a page shows of the Shotokan video register, decided in one place.
//
// Owner, 28 November 2026: "get the best video of Shotokan kata and techniques
// and put those pictures and YouTube video embeds here (no compute expense)".
//
// The register's own rule decides what may PLAY on an MMAKF page
// (src/data/shotokan/video-register.ts, `channelIsSourceOrganisation`):
//
//   · a recording an organisation uploaded to its own channel, with embedding
//     switched on, is shown through YouTube's own player — YouTube's terms
//     license every viewer to watch an uploader's content through embeds, and
//     the uploader here is the organisation that filmed it;
//   · a recording a third party uploaded is never played here, because nobody
//     knows the uploader had the right to upload it. It is a plain link to
//     YouTube, as it always was.
//
// Every played recording is labelled as an external reference with the
// organisation's name, so nothing reads as MMAKF footage or an affiliation.
// MMAKF's own footage is labelled as MMAKF's.
//
// Nothing here reads a database or calls a service. Pages pass these items to
// VideoShelf, which hands each one to TechnicalPlayer — the one rights gate.

import {
  KATA,
  type VerifiedVideo,
} from '@/data/kata';
import {
  playerRights,
  sourceByKey,
  videosForKata,
  videosOfType,
  type ContentType,
  type RegisteredVideo,
} from '@/data/shotokan/video-register';

export interface ShelfItem {
  id: string;
  title: string;
  channel: string;
  channelUrl: string;
  /** A rights value in TechnicalPlayer's vocabulary. */
  rights: string;
  durationSeconds: number | null;
  publishedOn: string | null;
  /** The credit line under the picture. */
  note: string;
  /** An optional MMAKF page about what the recording shows. */
  href?: string | null;
  hrefLabel?: string | null;
}

/** Demonstrations of a form before seminars and competition footage of it. */
const demonstrationsFirst = (a: RegisteredVideo, b: RegisteredVideo) =>
  Number(b.contentType === 'kata_demonstration') - Number(a.contentType === 'kata_demonstration');

const mayPlay = (v: RegisteredVideo) => playerRights(v) === 'embed_allowed';

/** "External reference · Japan Karate Association India's own channel". */
export function referenceNote(v: RegisteredVideo): string {
  const source = sourceByKey(v.discoveredVia);
  return source ? `External reference · ${source.organisation}’s own channel` : 'External reference';
}

/** Who pointed the library at a third-party upload, for the link list. */
export function listedBy(v: RegisteredVideo): string | null {
  const source = sourceByKey(v.discoveredVia);
  return source ? `listed by ${source.organisation}` : null;
}

export function registerItem(v: RegisteredVideo, extra: Partial<ShelfItem> = {}): ShelfItem {
  return {
    id: v.id,
    title: v.title,
    channel: v.channel,
    channelUrl: v.channelUrl,
    rights: playerRights(v),
    durationSeconds: v.durationSeconds,
    publishedOn: v.publishedOn,
    note: referenceNote(v),
    ...extra,
  };
}

/** MMAKF's own footage: the federation's to publish. */
export function footageItem(
  f: VerifiedVideo & { durationSeconds?: number | null; publishedOn?: string | null },
  extra: Partial<ShelfItem> = {},
): ShelfItem {
  return {
    id: f.youtubeId,
    title: f.title,
    channel: f.channel,
    channelUrl: f.channelUrl,
    rights: 'federation_owned',
    durationSeconds: f.durationSeconds ?? null,
    publishedOn: f.publishedOn ?? null,
    note: 'MMAKF training footage',
    ...extra,
  };
}

/** One kata: the recordings a page may play (demonstrations first) and the ones it only links. */
export function kataShelf(slug: string, limit = 4): { play: ShelfItem[]; links: RegisteredVideo[] } {
  const all = videosForKata(slug);
  return {
    play: all.filter(mayPlay).sort(demonstrationsFirst).slice(0, limit).map((v) => registerItem(v)),
    links: all.filter((v) => !mayPlay(v)),
  };
}

/**
 * The best playable demonstration of each kata that has one, in canon order.
 * `link` turns a path into the surface's own address.
 */
export function kataDemonstrations(link: (path: string) => string = (p) => p): ShelfItem[] {
  return KATA.flatMap((k) => {
    const v = videosForKata(k.slug).find((x) => mayPlay(x) && x.contentType === 'kata_demonstration');
    return v
      ? [registerItem(v, { note: `${k.name} · ${referenceNote(v)}`, href: link(`/kata/${k.slug}`), hrefLabel: `About ${k.name}` })]
      : [];
  });
}

/** Playable recordings of the given kinds, most authoritative source first. */
export function playableOfType(kinds: readonly ContentType[], limit = 12): ShelfItem[] {
  return kinds
    .flatMap((kind) => videosOfType(kind))
    .filter(mayPlay)
    .sort((a, b) => (sourceByKey(a.discoveredVia)?.authorityRank ?? 999) - (sourceByKey(b.discoveredVia)?.authorityRank ?? 999))
    .slice(0, limit)
    .map((v) => registerItem(v));
}

/**
 * A technique page: recordings tagged with the technique, then a demonstration
 * of each kata the technique's own record names — never a guess at which
 * recording shows the technique.
 */
export function techniqueShelf(
  tagged: readonly RegisteredVideo[],
  kata: readonly { slug: string; name: string }[],
  link: (path: string) => string = (p) => p,
  limit = 4,
): { play: ShelfItem[]; links: RegisteredVideo[] } {
  const play: ShelfItem[] = tagged.filter(mayPlay).map((v) => registerItem(v));
  const seen = new Set(play.map((p) => p.id));
  for (const k of kata) {
    if (play.length >= limit) break;
    const v = videosForKata(k.slug).find((x) => mayPlay(x) && x.contentType === 'kata_demonstration' && !seen.has(x.id));
    if (!v) continue;
    seen.add(v.id);
    play.push(registerItem(v, { note: `In the kata ${k.name} · ${referenceNote(v)}`, href: link(`/kata/${k.slug}`), hrefLabel: `About ${k.name}` }));
  }
  return { play: play.slice(0, limit), links: tagged.filter((v) => !mayPlay(v)) };
}
