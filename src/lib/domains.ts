// The federation's other domain names. Every page on them is sent, with one
// permanent redirect, to the same path on www.mmakf.in (src/middleware.ts).
// Owner, 30 November 2026: "we are adding karate.net.in, the SEO and all
// should come in this as well": one canonical address keeps the search standing
// in one place, and sign-ins and forms work (the Origin allow-list names
// www.mmakf.in, not the alias).
export const ALIAS_HOSTS = new Set(['karate.net.in', 'www.karate.net.in']);
