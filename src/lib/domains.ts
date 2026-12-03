// The federation's other domain names: every page on them is sent, with one
// permanent redirect, to the same path on www.mmakf.in (src/middleware.ts).
//
// karate.net.in is NOT one of them any more. From 30 November to 3 December
// 2026 it redirected here; on 3 December 2026 the owner made it Karate India
// Network's own website ("Do not redirect karate.net.in to mmakf.in"), served
// from this deployment by host (src/lib/kin.ts). None is listed today.
export const ALIAS_HOSTS = new Set<string>([]);
