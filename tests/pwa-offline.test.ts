// The service worker, run for real against a fake Cache Storage.
//
// What it must never do is store a page that was rendered for a signed-in
// person: src/middleware.ts marks those `Cache-Control: private, no-store`
// because the masthead names the account, and the previous worker cached them
// anyway — so a shared phone could show one member's pages to the next person
// while offline. These tests drive the worker's own fetch/install/activate
// handlers, not a description of them.
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import vm from 'node:vm';

const ORIGIN = 'https://www.mmakf.in';
const CODE = readFileSync('public/sw.js', 'utf8');

type Handler = (e: any) => void;
const keyOf = (req: any) => { const u = new URL(typeof req === 'string' ? req : req.url, ORIGIN); return u.pathname + u.search; };

function loadWorker(search = '?v=build-2') {
  const listeners: Record<string, Handler[]> = {};
  const stores = new Map<string, Map<string, Response>>();
  const open = async (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name)!;
    return {
      put: async (req: any, res: Response) => { m.set(keyOf(req), res); },
      addAll: async (urls: string[]) => { for (const u of urls) m.set(keyOf(u), new Response(`stored ${u}`, { status: 200 })); },
      keys: async () => [...m.keys()].map((k) => ({ url: ORIGIN + k })),
      delete: async (req: any) => m.delete(keyOf(req)),
    };
  };
  const caches = {
    open,
    match: async (req: any) => { for (const m of stores.values()) { const r = m.get(keyOf(req)); if (r) return r.clone(); } return undefined; },
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
  };
  const net = { online: true, respond: (_req: any) => new Response('<html>page</html>', { status: 200, headers: { 'Content-Type': 'text/html' } }) };
  const fetchImpl = async (req: any) => { if (!net.online) throw new TypeError('Failed to fetch'); return net.respond(req); };
  const location = new URL(`${ORIGIN}/sw.js${search}`);
  const self: any = {
    location,
    addEventListener: (t: string, f: Handler) => { (listeners[t] ??= []).push(f); },
    skipWaiting: () => undefined,
    clients: { claim: () => undefined, matchAll: async () => [], openWindow: async () => null },
    registration: { showNotification: async () => undefined, pushManager: {} },
  };
  vm.runInContext(CODE, vm.createContext({ self, caches, fetch: fetchImpl, location, URL, Response, Headers, Request, console, Promise, setTimeout, clients: self.clients }));

  async function dispatch(type: string, extra: Record<string, unknown> = {}) {
    const waits: Promise<unknown>[] = [];
    let responded: Promise<Response> | null = null;
    const e = { ...extra, waitUntil: (p: Promise<unknown>) => { waits.push(p); }, respondWith: (p: Promise<Response>) => { responded = Promise.resolve(p); } };
    for (const f of listeners[type] ?? []) f(e);
    const res = responded ? await responded : null;
    // Settle every waitUntil, including ones added while settling.
    for (let i = 0; i < waits.length; i++) await waits[i];
    return res as Response | null;
  }
  const navigate = (path: string) => dispatch('fetch', { request: { url: ORIGIN + path, method: 'GET', mode: 'navigate' } });
  const get = (path: string) => dispatch('fetch', { request: { url: ORIGIN + path, method: 'GET', mode: 'no-cors' } });
  return { stores, net, dispatch, navigate, get, listeners };
}

const pageCache = (w: ReturnType<typeof loadWorker>) => w.stores.get('mmakf-pages-build-2') ?? new Map();

describe('the service worker stores nothing personal', () => {
  let w: ReturnType<typeof loadWorker>;
  beforeEach(async () => {
    w = loadWorker();
    await w.dispatch('install');
    await w.dispatch('activate');
  });

  it('stores a public page fetched while online', async () => {
    const res = await w.navigate('/belt-system');
    expect(await res!.text()).toContain('page');
    expect(pageCache(w).has('/belt-system')).toBe(true);
  });

  it('never stores a page the server marked private (rendered for a signed-in person)', async () => {
    w.net.respond = () => new Response('<html>Namaste Asha</html>', { status: 200, headers: { 'Content-Type': 'text/html', 'Cache-Control': 'private, no-store' } });
    await w.navigate('/belt-system');
    expect(pageCache(w).has('/belt-system')).toBe(false);
  });

  it('never stores the member, payment or application areas, whatever their headers say', async () => {
    for (const p of ['/my', '/my/passport', '/pay/abc', '/checkout', '/application', '/learn/applications/R1', '/employee', '/seller/x', '/belt-record']) {
      await w.navigate(p);
      expect(pageCache(w).has(p), p).toBe(false);
    }
  });

  it('offline: a stored public page comes from the cache, anything else gets /offline', async () => {
    await w.navigate('/shotokan');
    w.net.online = false;
    expect(await (await w.navigate('/shotokan'))!.text()).toContain('page');
    expect(await (await w.navigate('/never-opened'))!.text()).toContain('stored /offline');
    expect(await (await w.navigate('/my/orders'))!.text()).toContain('stored /offline');
  });

  it('leaves feeds, calendars and the API to the network', async () => {
    expect(await w.get('/calendar.ics')).toBeNull();
    expect(await w.get('/api/health')).toBeNull();
    expect(await w.get('/sitemap.xml')).toBeNull();
  });

  it('keeps built assets and pictures, but not ones marked no-store', async () => {
    await w.get('/_astro/index.abc123.css');
    await w.get('/icons/icon-512.png');
    const assets = w.stores.get('mmakf-assets-build-2')!;
    expect(assets.has('/_astro/index.abc123.css')).toBe(true);
    expect(assets.has('/icons/icon-512.png')).toBe(true);
    w.net.respond = () => new Response('x', { status: 200, headers: { 'Cache-Control': 'no-store' } });
    await w.get('/images/private.jpg');
    expect(assets.has('/images/private.jpg')).toBe(false);
  });
});

describe('the caches are versioned by build', () => {
  it('names its caches after the ?v= it was registered with, and deletes every other cache on activate', async () => {
    const w = loadWorker('?v=build-2');
    for (const old of ['mmakf-v3', 'mmakf-pages-build-1', 'mmakf-assets-build-1']) w.stores.set(old, new Map([['/my', new Response('old')]]));
    await w.dispatch('install');
    await w.dispatch('activate');
    expect([...w.stores.keys()].sort()).toEqual(['mmakf-pages-build-2']);
    expect(pageCache(w).has('/offline')).toBe(true);
  });

  it('is registered with the build name by every page', () => {
    const base = readFileSync('src/layouts/Base.astro', 'utf8');
    expect(base).toMatch(/serviceWorker\.register\(`\/sw\.js\?v=\$\{encodeURIComponent\(document\.documentElement\.dataset\.build/);
    expect(base).toContain('data-build={BUILD_ID}');
  });
});

describe('the offline and install pages', () => {
  it('/offline stands alone: no layout, no masthead, noindex', () => {
    const page = readFileSync('src/pages/offline.astro', 'utf8');
    expect(page).not.toMatch(/import\s+Base/);
    expect(page).toContain('name="robots" content="noindex"');
  });
  it('/app explains installing on Android and iPhone and uses the browser prompt when offered', () => {
    expect(existsSync('src/pages/app.astro')).toBe(true);
    const page = readFileSync('src/pages/app.astro', 'utf8');
    expect(page).toContain('beforeinstallprompt');
    expect(page).toMatch(/Add to Home Screen/);
  });
});
