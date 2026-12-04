# Martial-arts knowledge import

The encyclopedia uses two content paths:

- The fixed `/martial-arts` directory contains original, source-linked guides that ship with the site.
- The Knowledge Centre stores expandable research articles in Postgres. Imports enter as drafts and always require a named editor before publication.

## What the importer does

`npm run knowledge:import -- --file <path-to-pack.json>` validates a source pack without changing the database. `--url <https-json-pack>` accepts a public HTTPS JSON pack; redirects are rechecked and non-public destinations are refused. The importer consumes structured editorial summaries and citations. It does not scrape or republish article text from arbitrary websites.

The pack can contain up to 40,000 distinct records. A valid record has a substantial original article, at least two external HTTPS references, a short summary, a supported category and a rights statement. Duplicate slugs, titles and exact bodies are rejected. The 40,000 ceiling is capacity for a source corpus, not a target for generated filler.

## Pack format

Use `docs/knowledge-import.example.json` as a starting point. The top-level fields are:

| Field | Purpose |
| --- | --- |
| `format` | Must be `mmakf-knowledge-import/v1`. |
| `packId` | Stable lowercase identifier for the research batch. |
| `sourceCheckedAt` | Date the cited sources were checked (`YYYY-MM-DD`). |
| `records` | Article drafts, one per stable slug. |

Each record supplies `slug`, `title`, `category`, `summary`, `bodyMarkdown`, `references`, and `rights`. Reference URLs are HTTPS or a local site path. `rights.basis` must be one of `original-synthesis`, `cc-by-4.0`, `cc-by-sa-4.0`, `public-domain` or `permission-granted`; the statement records what the pack author is entitled to use. A source citation alone does not grant permission to copy that source’s writing, photographs or illustrations.

## Import safely

1. Research authoritative organizations, rulebooks, government or cultural institutions, and record the publisher and exact page for each fact.
2. Write a distinct editorial explanation. Do not paste a source article into the body; add contextual explanation, limitations and practical questions a reader can use.
3. Validate the pack:

   ```powershell
   npm run knowledge:import -- --file .\content\martial-arts-pack.json
   ```

4. Apply a small batch first. `--limit` is useful for a review sample:

   ```powershell
   npm run knowledge:import -- --file .\content\martial-arts-pack.json --limit 25 --apply
   ```

5. After the sample is checked, import the full pack with `--apply`. The command inserts only missing slugs and never overwrites an existing article. It prints the database host/name without revealing credentials. `DATABASE_URL` must point to the intended environment; local `.env.local` is loaded only if the variable is absent.
6. In `/admin/knowledge`, search by title and page through the complete corpus. Imported entries are marked as research imports and cannot auto-publish. A named reviewer checks the copy, cited facts and rights record, then approves or returns it.

The migration `0134_knowledge_research_import.sql` adds the review gate and provenance snapshot. Run `npm run db:migrate` before the first import. Drafts and articles under review are absent from public routes and the sitemap. The sitemap advertises up to 45,000 published Knowledge Centre articles and enforces the 50,000 URL limit for the complete sitemap.

## SEO and page quality

Published articles get a stable canonical route, page title and summary, Article JSON-LD, named author and reviewer, citations, related links and sitemap inclusion. Search and category filters stay noindex. Equipment pages should answer fit, activity, class requirements, alternatives and when a beginner can wait before buying. Course or product suggestions belong only where the item fits the reader’s current task; they must not block the guide or imply that a purchase is required.

Do not publish a page just to occupy a keyword, city, belt, price or product permutation. Google’s policies call out large amounts of unoriginal or low-value pages regardless of how they were produced; pages should be kept out of the index until they have distinct, useful information.
