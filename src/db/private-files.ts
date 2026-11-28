// Private files: documents and attachments that must never be public.
//
// The public media store refuses anything classified above 'public' by design
// (src/lib/blob-store.ts), so licences, insurance, credentials and support
// screenshots are kept in Postgres (0119, bytea, 2 MB each) and served only
// through /api/files/[id] to the owner of the record they belong to and to the
// desk that handles it. Every file is validated by its SNIFFED type, refused if
// it carries markup or script, and stored with its SHA-256.
//
// Images may be shrunk in the visitor's own browser before they are sent (the
// upload forms do this; owner's brief on distributed computing: use the device
// for the user's own work, never secretly for anyone else's).

import { createHash } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import * as s from './schema';
import { privateFiles, specialists } from './extras.schema';
import { serviceProviders } from './event-ops.schema';
import { assertTicketDeskAccess } from './cases';
import { validateUpload, UploadError, type UploadPurpose } from '@/lib/uploads';
import { canAnywhere, type Principal } from '@/lib/rbac';

type DB = any;
export type OwnerKind = 'service_provider' | 'support_ticket' | 'specialist';

export class FileError extends Error {
  constructor(public code: string, message: string) { super(message); this.name = 'FileError'; }
}
export const isFileError = (e: unknown): e is FileError => e instanceof FileError;

const PURPOSE: Record<OwnerKind, UploadPurpose> = {
  service_provider: 'provider_document', support_ticket: 'support_attachment', specialist: 'specialist_credential',
};
const MAX_PER_OWNER = 12;

/** May this principal (or this guest, by ticket) see and add files on this record? */
async function mayAccess(db: DB, principal: Principal | null, kind: OwnerKind, ownerId: number, guestTicketId: number | null = null): Promise<boolean> {
  if (kind === 'service_provider') {
    const [p] = await db.select({ u: serviceProviders.applicantUserId }).from(serviceProviders).where(eq(serviceProviders.id, ownerId)).limit(1);
    if (!p) return false;
    return (principal?.userId != null && p.u === principal.userId) || canAnywhere(principal, 'competition:write');
  }
  if (kind === 'specialist') {
    const [p] = await db.select({ u: specialists.userId }).from(specialists).where(eq(specialists.id, ownerId)).limit(1);
    if (!p) return false;
    return (principal?.userId != null && p.u === principal.userId) || canAnywhere(principal, 'marketplace:verify');
  }
  const [t] = await db.select({ u: s.supportTickets.raisedByUserId }).from(s.supportTickets).where(eq(s.supportTickets.id, ownerId)).limit(1);
  if (!t) return false;
  if (guestTicketId === ownerId) return true;
  if (principal?.userId != null && t.u === principal.userId) return true;
  if (!principal) return false;
  try { await assertTicketDeskAccess(db, principal, ownerId); return true; } catch { return false; }
}

export async function storeFile(db: DB, principal: Principal | null, input: {
  ownerKind: OwnerKind; ownerId: number; filename: string; bytes: Uint8Array; declaredType?: string; guestTicketId?: number | null;
}) {
  if (!(await mayAccess(db, principal, input.ownerKind, input.ownerId, input.guestTicketId ?? null))) throw new FileError('forbidden', 'You cannot add files here.');
  let v;
  try {
    v = validateUpload({ bytes: input.bytes, filename: input.filename, declaredType: input.declaredType, purpose: PURPOSE[input.ownerKind] });
  } catch (err) {
    if (err instanceof UploadError) throw new FileError('bad_file', err.message);
    throw err;
  }
  const existing = await db.select({ id: privateFiles.id, sha: privateFiles.sha256 }).from(privateFiles)
    .where(and(eq(privateFiles.ownerKind, input.ownerKind), eq(privateFiles.ownerId, input.ownerId)));
  if (existing.length >= MAX_PER_OWNER) throw new FileError('too_many', `Up to ${MAX_PER_OWNER} files can be attached here.`);
  const sha = createHash('sha256').update(input.bytes).digest('hex');
  const same = existing.find((e: any) => e.sha === sha);
  if (same) return { id: same.id, duplicate: true };
  const [row] = await db.insert(privateFiles).values({
    ownerKind: input.ownerKind, ownerId: input.ownerId, purpose: v.purpose, filename: v.displayFilename,
    contentType: v.contentType, size: v.sizeBytes, sha256: sha, bytes: input.bytes, uploadedByUserId: principal?.userId ?? null,
  }).returning({ id: privateFiles.id });
  return { id: row.id, duplicate: false };
}

export async function listFiles(db: DB, principal: Principal | null, kind: OwnerKind, ownerId: number, guestTicketId: number | null = null) {
  if (!(await mayAccess(db, principal, kind, ownerId, guestTicketId))) return [];
  return db.select({ id: privateFiles.id, filename: privateFiles.filename, contentType: privateFiles.contentType, size: privateFiles.size, createdAt: privateFiles.createdAt })
    .from(privateFiles).where(and(eq(privateFiles.ownerKind, kind), eq(privateFiles.ownerId, ownerId))).orderBy(desc(privateFiles.id));
}

/** The file, if this principal (or guest) may read it; null otherwise — never a hint that it exists. */
export async function readFile(db: DB, principal: Principal | null, id: number, guestTicketId: number | null = null) {
  const [f] = await db.select().from(privateFiles).where(eq(privateFiles.id, Number(id))).limit(1);
  if (!f) return null;
  if (!(await mayAccess(db, principal, f.ownerKind as OwnerKind, f.ownerId, guestTicketId))) return null;
  return f;
}
