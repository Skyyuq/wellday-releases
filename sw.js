// 网页版的离线缓存：只管从缓存里取，下载和换版本在 load.js。
const here = new URL('./', self.location).href;
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

const meta = async (k) => (await (await caches.open('meta')).match(here + k))?.text();

self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || !u.href.startsWith(here) || u.search === '?fresh') return;
  e.respondWith((async () => {
    const nav = e.request.mode === 'navigate';
    if (nav) { // 新版下齐了，从这次打开开始用
      const next = await meta('next');
      if (next) { const m = await caches.open('meta'); await m.put(here + 'current', new Response(next)); await m.delete(here + 'next'); }
    }
    const v = await meta('current'), app = v && await caches.open('app-' + v);
    const hit = app && await app.match(nav ? here : u.origin + u.pathname);
    if (hit) return hit;
    if (!u.pathname.includes('/fonts/')) return fetch(e.request);
    // 少见的字和表情，用到才下载，下过就留着
    const fonts = await caches.open('fonts'), had = await fonts.match(u.href);
    if (had) return had;
    const page = app && await (await app.match(here))?.text(), m = page?.match(/id="info">(.*?)<\/script>/s);
    for (const b of [...(m ? JSON.parse(m[1]).cdn : []), here]) {
      try {
        const r = await fetch(b + u.href.slice(here.length), { signal: AbortSignal.timeout(15000) });
        if (r.ok) { await fonts.put(u.href, r.clone()); return r; }
      } catch (_) {}
    }
    return Response.error();
  })());
});
