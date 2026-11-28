// Upload validation. Q-30.
//
// A federation takes uploads it cannot avoid taking: grading certificates from
// other bodies, dojo affiliation documents, athlete photographs, medical
// clearances, safeguarding evidence. Several of those arrive from people the
// federation has no relationship with yet.
//
// THE RULE: A FILE IS WHAT ITS BYTES SAY IT IS, NOT WHAT ITS NAME OR ITS
// CONTENT-TYPE HEADER CLAIMS. Both are attacker-controlled. `photo.jpg` with a
// `image/jpeg` header can be an HTML document that executes when a browser opens
// it from the same origin as the admin panel.
//
// So every check here reads the actual bytes. There is no configuration that
// turns that off.
//
// WHAT THIS DOES NOT DO: it is not an antivirus. It rejects the shapes that are
// dangerous in a browser and the shapes that are not what they claim. Malware
// scanning needs a scanner, and §5 says so plainly rather than implying
// protection that is not here.

import crypto from 'node:crypto';

export class UploadError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'UploadError';
    this.code = code;
  }
}

// ─── What the federation accepts ────────────────────────────────────────────

export type UploadPurpose =
  | 'certificate_evidence'   // a grading certificate from another body
  | 'affiliation_document'   // dojo registration, insurance, venue proof
  | 'person_photograph'      // an athlete or instructor portrait
  | 'medical_document'       // clearance, injury report
  | 'case_evidence'          // safeguarding or disciplinary
  | 'governance_document'    // constitution, minutes, policy
  // A SELLER'S VERIFICATION EVIDENCE — GST certificate, PAN card, a letter of
  // brand authorisation, proof of address. Its own purpose rather than reusing
  // 'affiliation_document', and the distinction is not cosmetic: this material
  // identifies a private individual to a tax authority, so it is classified
  // 'restricted' and is readable only under the marketplace:verify authority.
  // Filing it under a purpose classified 'official' would have made a trader's
  // PAN card as widely readable as a dojo's insurance certificate.
  | 'seller_verification'
  | 'media_photograph'       // event photography
  // A member's own profile photo, stored ONLY after the member (or, for a
  // child, their parent or guardian) consented to its public display
  // (src/db/profile-photos.ts), and deleted when that consent is withdrawn.
  // Its own purpose, and public, unlike 'person_photograph': that one is an
  // identity photo held for the office, and must never reach the public store.
  | 'profile_photograph'
  // Kept in the database, never in the public store (src/db/private-files.ts, 0119).
  | 'provider_document'      // an event service provider's licence, insurance or registration
  | 'support_attachment'     // a screenshot or document attached to a support conversation
  | 'specialist_credential'; // a specialist's registration or qualification

interface PurposeRule {
  /** Accepted types, by SNIFFED type — never by the declared header. */
  accept: string[];
  maxBytes: number;
  /** Where the resulting record sits in the classification model. */
  classification: 'public' | 'member' | 'official' | 'confidential' | 'restricted' | 'highly_restricted';
}

/**
 * Size caps are an engineering limit, not federation policy: they exist because
 * a serverless function has finite memory and a request body has to fit in it.
 * They are stated here rather than hidden so an operator can see why a genuine
 * document was refused.
 */
export const PURPOSE_RULES: Record<UploadPurpose, PurposeRule> = {
  certificate_evidence: { accept: ['application/pdf', 'image/jpeg', 'image/png'], maxBytes: 10 * 1024 * 1024, classification: 'official' },
  affiliation_document: { accept: ['application/pdf', 'image/jpeg', 'image/png'], maxBytes: 10 * 1024 * 1024, classification: 'official' },
  person_photograph:    { accept: ['image/jpeg', 'image/png', 'image/webp'],      maxBytes: 5 * 1024 * 1024,  classification: 'member' },
  medical_document:     { accept: ['application/pdf', 'image/jpeg', 'image/png'], maxBytes: 10 * 1024 * 1024, classification: 'restricted' },
  seller_verification:  { accept: ['application/pdf', 'image/jpeg', 'image/png'], maxBytes: 10 * 1024 * 1024, classification: 'restricted' },
  case_evidence:        { accept: ['application/pdf', 'image/jpeg', 'image/png'], maxBytes: 25 * 1024 * 1024, classification: 'highly_restricted' },
  governance_document:  { accept: ['application/pdf'],                            maxBytes: 25 * 1024 * 1024, classification: 'public' },
  media_photograph:     { accept: ['image/jpeg', 'image/png', 'image/webp'],      maxBytes: 15 * 1024 * 1024, classification: 'public' },
  profile_photograph:   { accept: ['image/jpeg', 'image/png', 'image/webp'],      maxBytes: 3 * 1024 * 1024,  classification: 'public' },
  provider_document:     { accept: ['application/pdf', 'image/jpeg', 'image/png'], maxBytes: 2 * 1024 * 1024, classification: 'confidential' },
  support_attachment:    { accept: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'], maxBytes: 2 * 1024 * 1024, classification: 'confidential' },
  specialist_credential: { accept: ['application/pdf', 'image/jpeg', 'image/png'], maxBytes: 2 * 1024 * 1024, classification: 'confidential' },
};

// ─── Content sniffing ───────────────────────────────────────────────────────

/**
 * Magic-number signatures. Order matters only in that the first match wins, and
 * every signature is anchored at a known offset.
 */
const SIGNATURES: Array<{ type: string; offset: number; bytes: number[]; }> = [
  { type: 'application/pdf', offset: 0, bytes: [0x25, 0x50, 0x44, 0x46] },                 // %PDF
  { type: 'image/jpeg',      offset: 0, bytes: [0xFF, 0xD8, 0xFF] },
  { type: 'image/png',       offset: 0, bytes: [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A] },
  { type: 'image/gif',       offset: 0, bytes: [0x47, 0x49, 0x46, 0x38] },                 // GIF8
  { type: 'application/zip', offset: 0, bytes: [0x50, 0x4B, 0x03, 0x04] },                 // also docx/xlsx
];

function matches(buf: Uint8Array, sig: { offset: number; bytes: number[] }): boolean {
  if (buf.length < sig.offset + sig.bytes.length) return false;
  return sig.bytes.every((b, i) => buf[sig.offset + i] === b);
}

/**
 * Determine the real type from the bytes.
 *
 * WebP is checked separately because its signature is split: "RIFF" at 0 and
 * "WEBP" at 8. Treating it as a single contiguous run would accept any RIFF
 * container — including audio and video files — as an image.
 */
export function sniffType(buf: Uint8Array): string | null {
  if (buf.length >= 12) {
    const riff = buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46;
    const webp = buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50;
    if (riff && webp) return 'image/webp';
  }
  for (const sig of SIGNATURES) {
    if (matches(buf, sig)) return sig.type;
  }
  return null;
}

/**
 * Does this file contain markup a browser would execute?
 *
 * The attack: upload a "photograph" that is really HTML, then get someone to
 * open it from the federation's own origin. It then runs with the admin panel's
 * cookies. Content-type sniffing in older browsers, and any endpoint that serves
 * an upload without `Content-Disposition: attachment`, make this live.
 *
 * Only the first 2KB is examined — an executable payload has to appear early to
 * be parsed as markup, and scanning a 25MB scan of a constitution for angle
 * brackets would find them in the compressed stream and reject a valid file.
 */
export function containsExecutableMarkup(buf: Uint8Array): boolean {
  const head = Buffer.from(buf.subarray(0, 2048)).toString('latin1').toLowerCase();
  return (
    head.includes('<!doctype html') ||
    head.includes('<html') ||
    head.includes('<script') ||
    head.includes('<?php') ||
    head.includes('<%') ||                 // ASP / JSP
    head.includes('<svg')                  // SVG can carry script; never accepted
  );
}

// ─── Filenames ──────────────────────────────────────────────────────────────

/**
 * Produce a safe stored filename.
 *
 * The original is kept ONLY as a display label, never as a path. Path traversal,
 * NTFS alternate data streams, control characters and right-to-left override
 * marks (which visually reverse an extension so `exe.gpj` reads as `jpg.exe`)
 * are all removed here.
 */
export function safeFilename(original: string, extension: string): { stored: string; display: string } {
  const display = String(original ?? 'file')
    .replace(/[\x00-\x1f\x7f]/g, '')          // control characters
    .replace(/[‪-‮⁦-⁩]/g, '')   // bidirectional overrides
    .replace(/[/\\]/g, '_')                          // path separators
    .replace(/:/g, '_')                              // NTFS alternate data streams
    .replace(/\.{2,}/g, '.')                         // traversal
    .trim()
    .slice(0, 120) || 'file';

  // The stored name is generated, never derived from user input — the only way
  // to be certain a filename cannot be weaponised is not to use theirs.
  const stored = `${crypto.randomBytes(16).toString('hex')}${extension}`;
  return { stored, display };
}

const EXTENSIONS: Record<string, string> = {
  'application/pdf': '.pdf',
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

// ─── Validation ─────────────────────────────────────────────────────────────

export interface ValidatedUpload {
  ok: true;
  purpose: UploadPurpose;
  /** The SNIFFED type. The declared one is never propagated. */
  contentType: string;
  extension: string;
  sizeBytes: number;
  storedFilename: string;
  displayFilename: string;
  /** Detects a later swap of the stored file, and de-duplicates. */
  sha256: string;
  classification: PurposeRule['classification'];
  /** True when the declared type disagreed with the bytes — worth logging. */
  declaredTypeMismatch: boolean;
}

/**
 * Validate an uploaded file.
 *
 * `declaredType` is accepted only to be COMPARED against the sniffed type and
 * reported as a mismatch. It never decides anything: a header is whatever the
 * uploader chose to send.
 */
export function validateUpload(input: {
  bytes: Uint8Array;
  filename: string;
  declaredType?: string;
  purpose: UploadPurpose;
}): ValidatedUpload {
  const rule = PURPOSE_RULES[input.purpose];
  if (!rule) throw new UploadError('unknown_purpose', `Unknown upload purpose: ${input.purpose}`);

  const size = input.bytes.byteLength;
  if (size === 0) throw new UploadError('empty', 'The file is empty.');
  if (size > rule.maxBytes) {
    throw new UploadError(
      'too_large',
      `That file is ${(size / 1048576).toFixed(1)} MB. The limit for this kind of upload is ${(rule.maxBytes / 1048576).toFixed(0)} MB.`
    );
  }

  const sniffed = sniffType(input.bytes);
  if (!sniffed) {
    throw new UploadError(
      'unrecognised',
      'That file type is not recognised. Accepted: ' + rule.accept.join(', ') + '.'
    );
  }

  if (!rule.accept.includes(sniffed)) {
    // Deliberately reports what the file ACTUALLY is, so an uploader who
    // renamed a file to get past a filter learns that renaming does not work.
    throw new UploadError(
      'wrong_type',
      `That file is a ${sniffed}, which is not accepted for this purpose. Accepted: ${rule.accept.join(', ')}.`
    );
  }

  if (containsExecutableMarkup(input.bytes)) {
    throw new UploadError(
      'executable_content',
      'That file contains markup or script and cannot be accepted.'
    );
  }

  const declared = (input.declaredType ?? '').split(';')[0].trim().toLowerCase();
  const declaredTypeMismatch = Boolean(declared) && declared !== sniffed;

  const extension = EXTENSIONS[sniffed] ?? '.bin';
  const { stored, display } = safeFilename(input.filename, extension);

  return {
    ok: true,
    purpose: input.purpose,
    contentType: sniffed,
    extension,
    sizeBytes: size,
    storedFilename: stored,
    displayFilename: display,
    sha256: crypto.createHash('sha256').update(input.bytes).digest('hex'),
    classification: rule.classification,
    declaredTypeMismatch,
  };
}

/**
 * Headers for serving a stored upload back.
 *
 * `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff` are
 * both required. Without them a browser may decide for itself what a file is and
 * render it inline — which is the whole reason `containsExecutableMarkup` exists.
 *
 * Restricted material additionally gets `no-store`, so a shared or public cache
 * never holds a medical or safeguarding document.
 */
export function downloadHeaders(upload: {
  contentType: string;
  displayFilename: string;
  classification: ValidatedUpload['classification'];
}): Record<string, string> {
  const restricted = ['confidential', 'restricted', 'highly_restricted'].includes(upload.classification);
  return {
    'Content-Type': upload.contentType,
    'Content-Disposition': `attachment; filename="${upload.displayFilename.replace(/"/g, '')}"`,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': restricted ? 'private, no-store' : 'private, max-age=3600',
    // A stored document is never a script host, whatever it turns out to contain.
    'Content-Security-Policy': "default-src 'none'; sandbox",
  };
}

// ─── Malware scanning ───────────────────────────────────────────────────────

/**
 * Hook for a real scanner.
 *
 * Returns `scanned: false` when none is configured, and callers MUST surface
 * that rather than treating it as clean. An unscanned file marked clean is worse
 * than an unscanned file known to be unscanned — the first creates false
 * confidence, the second creates a decision.
 *
 * Nothing here pretends to scan. When MMAKF configures a scanner
 * (`MALWARE_SCAN_URL`), this posts to it and reports the verdict.
 */
export async function scanForMalware(bytes: Uint8Array): Promise<
  { scanned: false; reason: string } | { scanned: true; clean: boolean; detail?: string }
> {
  const endpoint = process.env.MALWARE_SCAN_URL;
  if (!endpoint) {
    return {
      scanned: false,
      reason: 'No malware scanner is configured (MALWARE_SCAN_URL unset). This file has NOT been scanned.',
    };
  }

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: bytes as any,
    });
    if (!res.ok) return { scanned: false, reason: `Scanner returned HTTP ${res.status}. This file has NOT been scanned.` };
    const body = await res.json().catch(() => ({}));
    return { scanned: true, clean: body.clean === true, detail: body.detail };
  } catch (err: any) {
    // A scanner outage must not silently pass files through as clean.
    return { scanned: false, reason: `Scanner unreachable (${err?.message}). This file has NOT been scanned.` };
  }
}

/** Is the upload subsystem fully configured, and if not, what is missing? */
export function uploadCapability(): { storage: boolean; scanner: boolean; notes: string[] } {
  const notes: string[] = [];
  const storage = Boolean(process.env.UPLOAD_STORAGE_URL);
  const scanner = Boolean(process.env.MALWARE_SCAN_URL);
  if (!storage) notes.push('No object storage configured (UPLOAD_STORAGE_URL). Uploads cannot be persisted.');
  if (!scanner) notes.push('No malware scanner configured (MALWARE_SCAN_URL). Files are validated by type and content but NOT scanned.');
  return { storage, scanner, notes };
}
