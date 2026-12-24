#!/usr/bin/env node
// Serves an in-process PGlite database over the real Postgres wire protocol.
//
// This exists so scripts/migrate.mjs can be verified EXACTLY as it runs against
// production — same driver, same TCP socket, same transactions — without
// depending on Docker or an installed Postgres. Used by scripts/verify-migrate.mjs.
//
//   node scripts/pg-testserver.mjs [port] [connections]
//
// [connections] is how many clients it serves at once; 1 when not given, which
// is what the migration checks want. A test that points a whole app at it
// passes more: with one, a second client's connection is simply dropped, and
// the app meets a refused connection instead of the database
// (tests/live-error-disclosure.test.ts, 24 December 2026).
//
// The clients share PGlite's ONE session, and with it the unnamed statement
// that postgres.js uses with prepare:false. So only one of them may be in the
// middle of a query at a time: two clients querying at once can have one
// client's Bind meet the other's statement. live-error-disclosure keeps its own
// connection idle while the page queries.

import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const port = Number(process.argv[2] || 5433);
const maxConnections = Math.max(1, Math.min(32, Number(process.argv[3]) || 1));
const db = await PGlite.create();
const server = new PGLiteSocketServer({ db, port, host: '127.0.0.1', maxConnections });
keepTheErrorRule(server.queryQueue);

await server.start();
console.log(`ready on 127.0.0.1:${port}`);

const shutdown = async () => {
  await server.stop();
  await db.close();
  process.exit(0);
};
/**
 * THE WIRE PROTOCOL'S RULE FOR ERRORS, which PGlite does not keep over a socket.
 * In the extended protocol a client sends Parse, Bind, Describe, Execute and
 * then Sync for each statement, and may send the next statement's messages
 * before reading any answer (postgres.js does). When one of them fails,
 * Postgres sends ONE ErrorResponse, ignores everything up to the Sync, and
 * sends ReadyForQuery for the Sync. PGlite sends ErrorResponse AND
 * ReadyForQuery at once for the failed message, then another ReadyForQuery for
 * the Sync. The client takes that second one as the end of its NEXT
 * statement, and from then on every answer belongs to the statement before:
 * measured 24 December 2026, a failed query and a 'select 1' sent together
 * came back succeeded and failed, the wrong way round, and a page that read a
 * missing table hung on its next request, waiting for an answer that had gone
 * to another query. Real Postgres, and Supabase, keep the rule; this keeps it
 * here: after an error the extra ReadyForQuery is dropped, and the messages up
 * to the Sync are ignored, as Postgres ignores them.
 */
function keepTheErrorRule(queue) {
  const failed = new Set();
  const enqueue = queue.enqueue.bind(queue);
  queue.enqueue = (handlerId, message, onData) => {
    const type = String.fromCharCode(message[0]);
    if (failed.has(handlerId) && 'PBDECH'.includes(type)) return Promise.resolve(0);
    if (type === 'S') failed.delete(handlerId);
    if (!'PBDEC'.includes(type)) return enqueue(handlerId, message, onData);
    let errored = false;
    // An answer can come in more than one piece (8 KB each, measured), and a piece
    // need not end where a message does: the incomplete end waits for the next
    // piece, so the rule is applied to whole messages only. It is COPIED: PGlite
    // writes each piece into the same buffer, so a view of it would be overwritten.
    let rest = new Uint8Array(0);
    return enqueue(handlerId, message, (piece) => {
      const data = rest.length ? concat([rest, piece]) : piece;
      const whole = wholeMessages(data);
      rest = data.slice(whole);
      if (!whole) return;
      const parts = backendMessages(data.subarray(0, whole));
      if (!parts) return onData(data.subarray(0, whole));
      const kept = [];
      for (const m of parts) {
        if (m[0] === 0x45) { errored = true; failed.add(handlerId); }        // 'E' ErrorResponse
        else if (m[0] === 0x5a && errored) continue;                         // 'Z' ReadyForQuery: the Sync sends it
        kept.push(m);
      }
      if (kept.length === parts.length) return onData(data.subarray(0, whole));
      const out = concat(kept);
      if (out.length) onData(out);
    }).finally(() => {
      // Never expected: an answer that ends inside a message. Passed on rather than lost.
      if (rest.length) { const tail = rest; rest = new Uint8Array(0); onData(tail); }
    });
  };
}

/** How many bytes at the start of `data` are whole backend messages. */
function wholeMessages(data) {
  let i = 0;
  while (i + 5 <= data.length) {
    const len = ((data[i + 1] << 24) | (data[i + 2] << 16) | (data[i + 3] << 8) | data[i + 4]) >>> 0;
    if (len < 4 || i + 1 + len > data.length) break;
    i += 1 + len;
  }
  return i;
}

function concat(chunks) {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

/** Backend output split into its messages, or null when it does not split cleanly (then it is passed on untouched). */
function backendMessages(data) {
  const out = [];
  for (let i = 0; i < data.length;) {
    if (i + 5 > data.length) return null;
    const len = ((data[i + 1] << 24) | (data[i + 2] << 16) | (data[i + 3] << 8) | data[i + 4]) >>> 0;
    if (len < 4 || i + 1 + len > data.length) return null;
    out.push(data.subarray(i, i + 1 + len));
    i += 1 + len;
  }
  return out;
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
