// 打开网页版：把整套文件下载到浏览器缓存，再从缓存启动。下过的不再下，断网也能开。
// 大文件走 cdn 里的节点（国内直连 GitHub Pages 很慢），不通就换下一个，最后才用本站；内容都核对 SHA-256。
(() => {
  const $ = (id) => document.getElementById(id), say = (t) => { if ($('say')) $('say').textContent = t; };
  const info = JSON.parse($('info').textContent), here = new URL('./', document.baseURI).href;
  // 页面原文，启动时存进缓存供断网时用。这时 body 还没被改过
  const PAGE = '<!DOCTYPE html>\n' + document.documentElement.outerHTML;
  const META = 'meta', cacheName = (v) => 'app-' + v;
  const chrome = /Chrome\//.test(navigator.userAgent);
  // 渲染引擎有两份：Chrome 用 chromium/ 里的，Safari 等用外面的
  const list = (x) => Object.entries(x.files).filter(([f]) => !f.startsWith('canvaskit/') || f.includes('/chromium/') === chrome);
  addEventListener('flutter-first-frame', () => { $('wait')?.remove(); setTimeout(update, 3000); });

  const hex = async (b) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map((x) => x.toString(16).padStart(2, '0')).join('');

  // 从一个地址下载；[idle] 毫秒没有新数据就放弃
  async function grab(url, sha, idle, signal, tick) {
    const c = new AbortController(), stop = () => c.abort();
    signal.addEventListener('abort', stop);
    let timer = setTimeout(stop, idle);
    try {
      const r = await fetch(url, { signal: c.signal, cache: 'no-cache' });
      if (!r.ok) throw Error(r.status);
      const parts = [], rd = r.body.getReader();
      for (let n = 0; ;) {
        const { done, value } = await rd.read();
        if (done) break;
        clearTimeout(timer); timer = setTimeout(stop, idle);
        parts.push(value); tick(n += value.length);
      }
      const body = new Blob(parts);
      if (await hex(await body.arrayBuffer()) !== sha) throw Error('内容不对');
      return new Response(body, { headers: { 'content-type': r.headers.get('content-type') || 'application/octet-stream', 'x-sha': sha } });
    } finally { clearTimeout(timer); signal.removeEventListener('abort', stop); }
  }

  // 先用第一个节点，5 秒还没下完就让下一个也开始，谁先下完用谁的
  function fetchFile(x, f, sha, tick) {
    const urls = [...x.cdn, here].map((b) => b + f), all = new AbortController();
    return new Promise((ok, no) => {
      let next = 0, live = 0, best = 0, timer;
      const start = () => {
        clearTimeout(timer);
        if (next >= urls.length) { if (!live) no(Error('下载失败：' + f)); return; }
        live++;
        grab(urls[next++], sha, 20000, all.signal, (n) => { if (n > best) tick(best = n); }).then((r) => { clearTimeout(timer); ok(r); all.abort(); }, () => { live--; if (!all.signal.aborted) start(); });
        timer = setTimeout(start, 5000);
      };
      start();
    });
  }

  // 把 [x] 这一版下齐。以前的版本里没变的文件直接拿来用
  async function download(x, show) {
    const to = await caches.open(cacheName(x.version)), todo = list(x), got = {}, total = todo.reduce((a, [, [, n]]) => a + n, 0);
    const old = []; for (const k of await caches.keys()) if (k.startsWith('app-')) old.push(await caches.open(k));
    const tick = (f, n) => { got[f] = n; show(Object.values(got).reduce((a, b) => a + b, 0) / total); };
    const work = async () => {
      for (let t; (t = todo.shift());) {
        const [f, [sha, size]] = t;
        let r;
        for (const c of old) { const h = await c.match(here + f); if (h?.headers.get('x-sha') === sha) { r = h; break; } }
        r ??= await fetchFile(x, f, sha, (n) => tick(f, n));
        await to.put(here + f, r);
        tick(f, size);
      }
    };
    todo.sort((a, b) => b[1][1] - a[1][1]);
    await Promise.all([1, 2, 3, 4, 5].map(work));
  }
  const setMeta = async (k, v) => (await caches.open(META)).put(here + k, new Response(v));
  const page = (html) => new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } });
  const fresh = async () => { const r = await fetch(here + '?fresh', { cache: 'no-store' }); if (!r.ok) throw Error(r.status); return r.text(); };

  // 打开以后在后台看有没有新版，下齐了记下来，下次打开就用
  async function update() {
    try {
      if (!navigator.serviceWorker?.controller) return;
      const html = await fresh(), m = html.match(/id="info">(.*?)<\/script>/s), x = m && JSON.parse(m[1]);
      if (!x || x.version === info.version) {
        for (const k of await caches.keys()) if (k.startsWith('app-') && k !== cacheName(info.version)) await caches.delete(k);
        return;
      }
      await download(x, () => {});
      await (await caches.open(cacheName(x.version))).put(here, page(html));
      await setMeta('next', x.version);
    } catch (_) {} // 没网就下次再看
  }

  function run(base) {
    globalThis.welldayBase = base;
    const s = document.createElement('script');
    s.src = base + 'flutter_bootstrap.js';
    s.onerror = () => fail();
    document.body.append(s);
  }
  function fail(e) { console.error(e); say('网络不通，没下载完。下过的部分会留着，再试一次接着下。'); $('bar').hidden = true; $('again').hidden = false; }

  // 等离线缓存接管这一页
  async function control() {
    const sw = navigator.serviceWorker;
    for (let i = 0; ; i++) try { await sw.register('sw.js'); break; } catch (e) { if (i === 3) throw e; await new Promise((r) => setTimeout(r, 1500)); }
    if (sw.controller) return true;
    return Promise.race([new Promise((r) => sw.addEventListener('controllerchange', () => r(true))), new Promise((r) => setTimeout(r, 20000, false))]);
  }

  (async () => {
    // 微信里和无痕模式下没有离线缓存，直接从节点打开
    if (!navigator.serviceWorker || !globalThis.caches || !globalThis.crypto?.subtle) return run(info.cdn[0] ?? here);
    try {
      const ready = control().catch(() => false), c = await caches.open(cacheName(info.version));
      if (!(await c.match(here))) {
        $('bar').hidden = false;
        await download(info, (p) => { $('bar').value = p; say(`第一次打开要下载，${Math.min(99, Math.floor(p * 100))}%`); });
        await c.put(here, page(PAGE));
        await setMeta('current', info.version);
        say('下载好了，正在打开');
      }
      run((await ready) ? here : info.cdn[0] ?? here);
    } catch (e) { fail(e); }
  })();
})();
