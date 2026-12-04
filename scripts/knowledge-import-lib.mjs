import { createHash } from 'node:crypto';

export const KNOWLEDGE_IMPORT_FORMAT = 'mmakf-knowledge-import/v1';
export const KNOWLEDGE_IMPORT_LIMIT = 40_000;
const RIGHTS_BASES = new Set(['original-synthesis', 'cc-by-4.0', 'cc-by-sa-4.0', 'public-domain', 'permission-granted']);
const CATEGORIES = new Set([
  'technique', 'kata', 'kumite', 'grading', 'training', 'safety', 'history', 'parents', 'coaching', 'federation',
  'discipline', 'equipment', 'rules', 'culture',
]);

const text = (value) => typeof value === 'string' ? value.trim() : '';
const words = (value) => text(value).match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
const hash = (value) => createHash('sha256').update(value).digest('hex');
const normalized = (value) => text(value).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ');

function validSourceUrl(value) {
  const url = text(value);
  if (url.startsWith('/') && !url.startsWith('//')) return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

/** Validate the complete data pack before opening a database connection. */
export function validateKnowledgePack(input) {
  const errors = [];
  const warnings = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: ['The pack must be a JSON object.'], warnings, records: [] };
  }
  if (input.format !== KNOWLEDGE_IMPORT_FORMAT) errors.push(`format must be "${KNOWLEDGE_IMPORT_FORMAT}".`);
  const packId = text(input.packId);
  if (!/^[a-z0-9][a-z0-9-]{2,79}$/.test(packId)) errors.push('packId must be a 3–80 character lowercase slug.');
  const checkedAt = text(input.sourceCheckedAt);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(checkedAt) || Number.isNaN(Date.parse(`${checkedAt}T00:00:00Z`))) {
    errors.push('sourceCheckedAt must be a real date in YYYY-MM-DD format.');
  }
  if (!Array.isArray(input.records) || input.records.length === 0) {
    errors.push('records must contain at least one article.');
    return { ok: false, errors, warnings, records: [] };
  }
  if (input.records.length > KNOWLEDGE_IMPORT_LIMIT) errors.push(`A pack can contain at most ${KNOWLEDGE_IMPORT_LIMIT.toLocaleString()} records.`);

  const seenSlugs = new Set();
  const seenTitles = new Set();
  const seenBodies = new Set();
  const records = [];
  for (const [index, raw] of input.records.entries()) {
    const label = `record ${index + 1}`;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { errors.push(`${label}: expected an object.`); continue; }
    const slug = text(raw.slug);
    const title = text(raw.title);
    const summary = text(raw.summary);
    const bodyMarkdown = text(raw.bodyMarkdown);
    const category = text(raw.category);
    const rights = raw.rights && typeof raw.rights === 'object' ? raw.rights : {};
    const rightsBasis = text(rights.basis);
    const rightsStatement = text(rights.statement);

    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 90) errors.push(`${label}: slug must be a lowercase URL slug (up to 90 characters).`);
    if (!title || title.length > 200) errors.push(`${label}: title is required and must be at most 200 characters.`);
    if (!summary || summary.length < 40 || summary.length > 400) errors.push(`${label}: summary must be 40–400 characters.`);
    if (!CATEGORIES.has(category)) errors.push(`${label}: category "${category}" is not supported.`);
    if (bodyMarkdown.length < 1_200 || bodyMarkdown.length > 60_000 || words(bodyMarkdown) < 200) {
      errors.push(`${label}: body must be 1,200–60,000 characters and at least 200 words.`);
    }
    if (!RIGHTS_BASES.has(rightsBasis)) errors.push(`${label}: rights.basis must identify the source-use basis.`);
    if (rightsStatement.length < 30 || rightsStatement.length > 1_000) errors.push(`${label}: rights.statement must explain what content may be reused and how it is attributed.`);
    if (rightsBasis === 'original-synthesis' && !/\b(original|authored|written|created)\b/i.test(rightsStatement)) {
      errors.push(`${label}: original-synthesis must say the article text is original editorial work.`);
    }
    if (!Array.isArray(raw.references) || raw.references.length < 2 || raw.references.length > 30) {
      errors.push(`${label}: include 2–30 references.`);
    }
    const references = [];
    for (const [refIndex, source] of (Array.isArray(raw.references) ? raw.references : []).entries()) {
      const refLabel = `${label}, reference ${refIndex + 1}`;
      const ref = {
        title: text(source?.title),
        url: text(source?.url) || null,
        publisher: text(source?.publisher) || null,
        note: text(source?.note) || null,
      };
      if (!ref.title || ref.title.length > 300) errors.push(`${refLabel}: title is required (up to 300 characters).`);
      if (ref.url && !validSourceUrl(ref.url)) errors.push(`${refLabel}: URL must be an HTTPS source or a local path beginning with one slash.`);
      if (ref.publisher && ref.publisher.length > 200) errors.push(`${refLabel}: publisher must be at most 200 characters.`);
      if (ref.note && ref.note.length > 500) errors.push(`${refLabel}: note must be at most 500 characters.`);
      references.push(ref);
    }

    const titleKey = normalized(title);
    const bodyKey = hash(normalized(bodyMarkdown));
    if (slug && seenSlugs.has(slug)) errors.push(`${label}: duplicate slug "${slug}" in this pack.`);
    if (titleKey && seenTitles.has(titleKey)) errors.push(`${label}: duplicate title in this pack.`);
    if (bodyKey && seenBodies.has(bodyKey)) errors.push(`${label}: duplicate body in this pack.`);
    if (slug) seenSlugs.add(slug);
    if (titleKey) seenTitles.add(titleKey);
    if (bodyKey) seenBodies.add(bodyKey);

    const externalSources = references.filter((r) => r.url?.startsWith('https://')).length;
    if (externalSources < 2) errors.push(`${label}: at least two references must link to external HTTPS sources.`);
    if (rightsBasis.startsWith('cc-') && !rightsStatement.toLowerCase().includes('attribut')) {
      errors.push(`${label}: Creative Commons content needs an explicit attribution statement.`);
    }
    if (rightsBasis === 'permission-granted' && !/permission|licen[cs]/i.test(rightsStatement)) {
      errors.push(`${label}: state how permission or a licence was granted.`);
    }

    records.push({
      slug, title, summary, bodyMarkdown, category,
      authorName: text(raw.authorName) || 'MMAKF Editorial Team',
      authorCredentials: text(raw.authorCredentials) || null,
      rights: { basis: rightsBasis, statement: rightsStatement },
      references,
    });
  }

  if (records.length >= 100 && new Set(records.map((r) => r.category)).size === 1) {
    warnings.push('Large single-category packs are harder to review. Consider smaller, discipline-specific packs.');
  }
  return {
    ok: errors.length === 0,
    errors: errors.slice(0, 200),
    errorCount: errors.length,
    warnings,
    packId,
    sourceCheckedAt: checkedAt,
    records,
    duplicates: {
      slugs: seenSlugs.size,
      titles: seenTitles.size,
      bodies: seenBodies.size,
    },
  };
}
