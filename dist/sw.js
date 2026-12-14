/* TimeMate Service Worker
 *
 * 两个作用：
 *   1. 断网也能打开（缓存应用外壳）
 *   2. 让浏览器把它当成可安装的 App —— Chrome/Edge 的「安装 / 添加到主屏幕」
 *      要求站点有 manifest + service worker，否则只能存个书签式快捷方式。
 *
 * 缓存策略（分两种，别混）：
 *   - 页面文档：**先走网络**，拿到就顺手更新缓存，失败才回缓存。
 *     文档若也用"缓存优先"，重新部署后用户永远看到旧版（PWA 经典坑）。
 *   - 其它静态资源（图标 / manifest）：缓存优先，快。
 */
const CACHE = 'timemate-v3';
const ASSETS = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png'];
const STATIC_URLS = new Set(ASSETS.map((path) => new URL(path, self.location.href).href));
const HOME_URLS = new Set(ASSETS.slice(0, 2).map((path) => new URL(path, self.location.href).href));

async function fetchStatic(req, cacheKey) {
  const res = await fetch(req);
  if (res.ok && !res.redirected) {
    const cache = await caches.open(CACHE).catch(() => null);
    if (cache) {
      if (/\b(?:private|no-store)\b/i.test(res.headers.get('Cache-Control') || '')) {
        await cache.delete(cacheKey).catch(() => {});
      } else {
        await cache.put(cacheKey, res.clone()).catch(() => {});
      }
    }
  }
  return res;
}

self.addEventListener('install', (e) => {
  e.waitUntil(
    Promise.allSettled([...STATIC_URLS].map((url) => fetchStatic(url, url)))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('timemate-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;

  // Fragment routing changes the view without changing the public shell.
  const url = new URL(req.url);
  url.hash = '';
  const cacheKey = url.href;
  // 只缓存明确列出的静态文件。预置课表、账号接口及版本查询直接走网络。
  if (!STATIC_URLS.has(cacheKey)) return;

  if (HOME_URLS.has(cacheKey)) {
    e.respondWith(
      fetchStatic(req, cacheKey).catch(() => caches.open(CACHE).then((c) => c.match(cacheKey)))
    );
    return;
  }

  e.respondWith(
    caches.open(CACHE).then((c) => c.match(cacheKey)).then((hit) => hit || fetchStatic(req, cacheKey))
  );
});
