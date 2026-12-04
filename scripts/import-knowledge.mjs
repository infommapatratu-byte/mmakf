#!/usr/bin/env node
// Import an original, source-cited research pack as drafts that always require
// a named human reviewer. No web page text is scraped or published by this
// command. See docs/KNOWLEDGE-IMPORT.md.
import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import postgres from 'postgres';
import { tlsFor, tlsHint } from './db-tls.mjs';
import { validateKnowledgePack, KNOWLEDGE_IMPORT_FORMAT } from './knowledge-import-lib.mjs';

const MAX_PACK_BYTES = 150 * 1024 * 1024;
const BATCH_SIZE = 400;

function args(argv) {
  const out = { apply: false, file: '', url: '', limit: 0 };
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i];
    if (v === '--apply') out.apply = true;
    else if (v === '--file') out.file = argv[++i] ?? '';
    else if (v === '--url') out.url = argv[++i] ?? '';
    else if (v === '--limit') out.limit = Number(argv[++i] ?? 0);
    else if (v === '--help' || v === '-h') out.help = true;
    else throw new Error(`Unknown argument: ${v}`);
  }
  if (out.file && out.url) throw new Error('Choose either --file or --url.');
  if (!out.file && !out.url && !out.help) throw new Error('Provide --file <path> or --url <https-json-pack>.');
  if (out.limit && (!Number.isInteger(out.limit) || out.limit < 1)) throw new Error('--limit must be a positive integer.');
  return out;
}

function isPrivateAddress(address) {
  const family = isIP(address);
  if (family === 4) {
    const n = address.split('.').map(Number);
    return n[0] === 0 || n[0] === 10 || n[0] === 127 || n[0] >= 224
      || (n[0] === 100 && n[1] >= 64 && n[1] <= 127)
      || (n[0] === 169 && n[1] === 254)
      || (n[0] === 172 && n[1] >= 16 && n[1] <= 31)
      || (n[0] === 192 && (n[1] === 168 || n[1] === 0))
      || (n[0] === 198 && (n[1] === 18 || n[1] === 19));
  }
  if (family === 6) {
    const ip = address.toLowerCase();
    return ip === '::' || ip === '::1' || ip.startsWith('fc') || ip.startsWith('fd')
      || ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')
      || ip.startsWith('::ffff:');
  }
  return true;
}

async function assertPublicHttps(urlString) {
  const url = new URL(urlString);
  if (url.protocol !== 'https:' || url.username || url.password || url.port && url.port !== '443') {
    throw new Error('Remote packs must use public HTTPS without credentials or a custom port.');
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('Remote pack host must be public.');
  }
  const records = isIP(host) ? [{ address: host }] : await lookup(host, { all: true, verbatim: true });
  if (!records.length || records.some((r) => isPrivateAddress(r.address))) throw new Error('Remote pack host resolves to a non-public address.');
  return url;
}

async function readRemote(urlString) {
  let url = urlString;
  for (let redirects = 0; redirects <= 3; redirects++) {
    await assertPublicHttps(url);
    const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(45_000), headers: { Accept: 'application/json' } });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      if (redirects === 3) throw new Error('Remote pack redirected too many times.');
      const next = response.headers.get('location');
      if (!next) throw new Error('Remote pack returned a redirect without a destination.');
      url = new URL(next, url).href;
      continue;
    }
    if (!response.ok) throw new Error(`Remote pack returned HTTP ${response.status}.`);
    const type = response.headers.get('content-type') ?? '';
    if (!/application\/(?:[a-z.+-]*\+)?json\b/i.test(type)) throw new Error('Remote pack must have an application/json content type.');
    const length = Number(response.headers.get('content-length') ?? 0);
    if (length > MAX_PACK_BYTES) throw new Error('Remote pack exceeds 150 MB.');
    const data = new Uint8Array(await response.arrayBuffer());
    if (data.byteLength > MAX_PACK_BYTES) throw new Error('Remote pack exceeds 150 MB.');
    return JSON.parse(new TextDecoder().decode(data));
  }
  throw new Error('Could not load remote pack.');
}

async function readPack(opts) {
  if (opts.url) return readRemote(opts.url);
  const path = resolve(opts.file);
  const info = await stat(path);
  if (info.size > MAX_PACK_BYTES) throw new Error('Pack exceeds 150 MB.');
  return JSON.parse(await readFile(path, 'utf8'));
}

function safeDatabaseLabel(connectionString) {
  try {
    const url = new URL(connectionString);
    return `${url.hostname}/${url.pathname.replace(/^\//, '') || 'database'}`;
  } catch {
    return 'configured database';
  }
}

async function insertBatch(sql, pack, records) {
  if (!records.length) return 0;
  const rows = records.map((r) => ({
    slug: r.slug,
    title: r.title,
    category: r.category,
    summary: r.summary,
    body_markdown: r.bodyMarkdown,
    author_name: r.authorName,
    author_credentials: r.authorCredentials,
    rights_basis: r.rights.basis,
    rights_statement: r.rights.statement,
    source_checked_at: pack.sourceCheckedAt,
  }));
  return sql.begin(async (tx) => {
    const inserted = await tx`
      INSERT INTO knowledge_articles
        (slug, category, title, summary, body_markdown, author_name, author_credentials,
         status, editorial_review_required, source_provenance, review_notes, created_at, updated_at)
      SELECT x.slug, x.category, x.title, x.summary, x.body_markdown, x.author_name, x.author_credentials,
        'draft', true,
        jsonb_build_object(
          'format', ${KNOWLEDGE_IMPORT_FORMAT},
          'packId', ${pack.packId},
          'sourceCheckedAt', x.source_checked_at,
          'rightsBasis', x.rights_basis,
          'rightsStatement', x.rights_statement,
          'sourceCount', 0
        ),
        'Imported research pack: a named editor must verify every fact, reference and rights statement before publication.',
        now(), now()
      FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS x(
        slug text, title text, category text, summary text, body_markdown text,
        author_name text, author_credentials text, rights_basis text,
        rights_statement text, source_checked_at date
      )
      ON CONFLICT (slug) DO NOTHING
      RETURNING id, slug
    `;
    if (!inserted.length) return 0;
    const sourceRows = [];
    const bySlug = new Map(records.map((r) => [r.slug, r]));
    for (const article of inserted) {
      const record = bySlug.get(article.slug);
      if (!record) continue;
      for (const [i, ref] of record.references.entries()) {
        sourceRows.push({ article_id: article.id, title: ref.title, url: ref.url, publisher: ref.publisher, note: ref.note, display_order: i });
      }
    }
    if (sourceRows.length) {
      await tx`
        INSERT INTO knowledge_references (article_id, title, url, publisher, note, display_order)
        SELECT x.article_id, x.title, x.url, x.publisher, x.note, x.display_order
        FROM jsonb_to_recordset(${JSON.stringify(sourceRows)}::jsonb) AS x(
          article_id integer, title text, url text, publisher text, note text, display_order integer
        )
      `;
    }
    await tx`
      UPDATE knowledge_articles AS a SET source_provenance = jsonb_set(a.source_provenance, '{sourceCount}', to_jsonb(counts.n))
      FROM (
        SELECT article_id, count(*)::int AS n FROM knowledge_references
        WHERE article_id = ANY(${inserted.map((r) => r.id)}::int[]) GROUP BY article_id
      ) AS counts WHERE a.id = counts.article_id
    `;
    return inserted.length;
  });
}

async function main() {
  const opts = args(process.argv.slice(2));
  if (opts.help) {
    console.log('Usage: node scripts/import-knowledge.mjs --file <pack.json> [--apply] [--limit <n>]');
    console.log('       node scripts/import-knowledge.mjs --url <https-json-pack> [--apply] [--limit <n>]');
    console.log('Dry-run is the default. --apply writes only new, unpublished drafts that require named review.');
    return;
  }
  const raw = await readPack(opts);
  const checked = validateKnowledgePack(raw);
  if (!checked.ok) {
    console.error(`Pack validation failed (${checked.errorCount ?? checked.errors.length} issue(s)).`);
    for (const error of checked.errors) console.error(`- ${error}`);
    process.exitCode = 1;
    return;
  }
  const records = opts.limit ? checked.records.slice(0, opts.limit) : checked.records;
  if (opts.limit && opts.limit > checked.records.length) throw new Error('--limit cannot exceed the record count.');
  console.log(`Valid pack: ${checked.packId}`);
  console.log(`Source checked: ${checked.sourceCheckedAt}`);
  console.log(`Validated records: ${checked.records.length.toLocaleString()}`);
  console.log(`This run: ${records.length.toLocaleString()} new-draft candidates`);
  console.log('Publication state: draft; every imported article requires a named human review.');
  for (const warning of checked.warnings) console.warn(`Warning: ${warning}`);
  if (!opts.apply) {
    console.log('Dry run only. Re-run with --apply to insert missing slugs. Existing records are never updated.');
    return;
  }

  if (!process.env.DATABASE_URL && typeof process.loadEnvFile === 'function') {
    try { process.loadEnvFile('.env.local'); } catch { /* explicit env or Vercel environment is also supported */ }
  }
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is required for --apply.');
  console.log(`Writing to: ${safeDatabaseLabel(databaseUrl)}`);
  const sql = postgres(databaseUrl, { ...tlsFor(databaseUrl), max: 1, prepare: false, connect_timeout: 15, idle_timeout: 5 });
  try {
    const columns = await sql`SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'knowledge_articles'`;
    const columnNames = new Set(columns.map((r) => r.column_name));
    if (!columnNames.has('editorial_review_required') || !columnNames.has('source_provenance')) {
      throw new Error('The database is missing the research-import migration. Run npm run db:migrate first.');
    }
    let created = 0;
    for (let at = 0; at < records.length; at += BATCH_SIZE) {
      const batch = records.slice(at, at + BATCH_SIZE);
      created += await insertBatch(sql, { packId: checked.packId, sourceCheckedAt: checked.sourceCheckedAt }, batch);
      console.log(`Processed ${Math.min(at + batch.length, records.length).toLocaleString()} / ${records.length.toLocaleString()}`);
    }
    console.log(`Inserted ${created.toLocaleString()} new review-required drafts; skipped ${records.length - created} existing slugs.`);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((error) => {
  console.error(error?.message ?? String(error));
  const hint = tlsHint(error);
  if (hint) console.error(hint);
  process.exitCode = 1;
});
