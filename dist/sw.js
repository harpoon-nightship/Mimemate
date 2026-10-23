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
const CACHE = 'timemate-v2';
const ASSETS = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(ASSETS))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;

  // 只管自己站点下的资源；识别服务在另一个端口（127.0.0.1:8765），不碰
  let same;
  try { same = new URL(req.url).origin === self.location.origin; } catch (err) { same = false; }
  if (!same) return;

  const isDoc = req.mode === 'navigate' || req.destination === 'document';

  if (isDoc) {
    e.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('./index.html', copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match(req).then((hit) => hit || caches.match('./index.html')))
    );
    return;
  }

  e.respondWith(
    caches.match(req).then((hit) => {
      if (hit) return hit;
      return fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match('./index.html'));
    })
  );
});
