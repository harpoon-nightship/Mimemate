#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
TimeMate 构建脚本
把 src/ 下的 HTML / CSS / JS 打包成单个可离线运行的文件。

产出：
  dist/index.html            单文件应用（可做静态部署根目录）
  dist/manifest.webmanifest  PWA 清单
  dist/sw.js                 Service Worker（离线缓存）
  dist/icon-192.png          应用图标
  dist/icon-512.png
  TimeMate.html              同样的单文件，放在项目根目录，方便双击 / 传手机

用法：
  python build.py
"""
import json
import time
import os
import re
import shutil
import sys

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

ROOT = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(ROOT, "src")
DIST = os.path.join(ROOT, "dist")

INLINE_RE = re.compile(r"[ \t]*<!--\s*@inline\s+([^\s]+?)\s*-->")

MANIFEST = """{
  "name": "TimeMate 时间管理",
  "short_name": "TimeMate",
  "description": "课表 + 待办 DDL + 长期规划，含周视图与月视图的离线时间管理工具",
  "start_url": "./index.html",
  "scope": "./",
  "display": "standalone",
  "orientation": "portrait-primary",
  "background_color": "#f3f6fb",
  "theme_color": "#3f6fd8",
  "lang": "zh-CN",
  "icons": [
    { "src": "icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any" },
    { "src": "icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any" },
    { "src": "icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" }
  ]
}
"""

SW_JS = r"""/* TimeMate Service Worker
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
"""


def read(path):
    with open(path, "r", encoding="utf-8") as f:
        return f.read()


def write(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)


def seeded_page(html, seed_text):
    """生成"打开就自带课表"的页面（/class/ 和 /u/<slug>/ 都用它）。

    两件事：
      1. 注入 <base href="/">。这些页面挂在 /class/、/u/k7m2xd/ 这种子路径下，
         而页面里的 manifest.webmanifest 和 sw.js 都是**相对路径** ——
         不指定 base 就会去找 /class/sw.js（404），结果是
         "添加到主屏幕"失效、离线缓存也注册不上。
      2. 把课表塞进 window.__TM_SEED（放在第一个 <script> 前面，保证早于 App.init）。
         JSON 里的 "</" 要转义，否则会把 <script> 提前闭合。
    """
    safe = seed_text.replace("</", "<\\/")
    out = html
    if "<base " not in out:
        out = out.replace("<head>", '<head>\n<base href="/">', 1)
    return out.replace(
        "<script>",
        "<script>window.__TM_SEED = " + safe + ";</script>\n<script>",
        1)


def build_html():
    html = read(os.path.join(SRC, "index.html"))
    missing = []

    def repl(m):
        rel = m.group(1)
        full = os.path.join(SRC, rel.replace("/", os.sep))
        if not os.path.isfile(full):
            missing.append(rel)
            return m.group(0)
        content = read(full)
        # 剥掉 BOM。BOM 出现在 <style> 里不是"文件开头"，CSS 解析器会把它当成
        # 选择器的一部分，把紧跟其后的 :root{...} 整块吃掉——整个主题变量就全没了
        # （真踩过：全站突然没有颜色）。JS 里 BOM 会被当空白，所以只在 CSS 上显形，
        # 但两种情况都剥掉更省事。
        content = content.lstrip("\ufeff")
        if rel.endswith(".css"):
            return "<style>\n" + content + "\n</style>"
        if rel.endswith(".js"):
            return "<script>\n" + content + "\n</script>"
        return content

    out = INLINE_RE.sub(repl, html)
    if missing:
        raise SystemExit("内联失败，找不到文件: " + ", ".join(missing))
    if "@inline" in out:
        raise SystemExit("仍有未处理的 @inline 标记")
    return out


def make_icons():
    """画应用图标：圆角渐变方块 + 白色「T」。

    这个 T 和 App 顶栏里的 .brand__logo 是同一个标志（渐变 #3f6fd8 → #7d5cf0），
    所以桌面快捷方式、手机主屏幕、App 里看到的是同一个图标。
    T 用几何方式画（横梁 + 竖笔），不依赖字体文件，哪台机器上跑都一样。

    产出：
      dist/icon-192.png / icon-512.png   PWA 图标（手机「添加到主屏幕」用）
      TimeMate.ico                        Windows 快捷方式用（多尺寸）
    """
    try:
        from PIL import Image, ImageDraw
    except Exception:
        print("  跳过图标生成（未安装 Pillow）")
        return False

    def rounded(size):
        scale = 4
        s = size * scale
        img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
        r = int(s * 0.22)
        # 渐变底：从上到下蓝 -> 紫（和 styles.css 的 --accent / #7d5cf0 一致）
        top = (63, 111, 216)
        bottom = (125, 92, 240)
        grad = Image.new("RGB", (1, s))
        for y in range(s):
            t = y / max(1, s - 1)
            grad.putpixel((0, y), (
                int(top[0] + (bottom[0] - top[0]) * t),
                int(top[1] + (bottom[1] - top[1]) * t),
                int(top[2] + (bottom[2] - top[2]) * t),
            ))
        grad = grad.resize((s, s))
        mask = Image.new("L", (s, s), 0)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, s - 1, s - 1], radius=r, fill=255)
        img.paste(grad, (0, 0), mask)

        # 白色 T：横梁 + 竖笔，居中。比例对着 App 里 36px 标志调过。
        d = ImageDraw.Draw(img)
        w = s * 0.52          # T 的总宽
        h = s * 0.52          # T 的总高
        bar = s * 0.105       # 横梁厚度
        stem = s * 0.115      # 竖笔厚度
        x0 = (s - w) / 2
        y0 = (s - h) / 2
        d.rectangle([x0, y0, x0 + w, y0 + bar], fill=(255, 255, 255, 255))
        d.rectangle([s / 2 - stem / 2, y0, s / 2 + stem / 2, y0 + h], fill=(255, 255, 255, 255))
        return img.resize((size, size), Image.LANCZOS)

    rounded(192).save(os.path.join(DIST, "icon-192.png"))
    big = rounded(512)
    big.save(os.path.join(DIST, "icon-512.png"))
    # Windows 快捷方式用的多尺寸 ico（16~256，小到任务栏大到桌面都能清晰）
    big.save(os.path.join(ROOT, "TimeMate.ico"),
             sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    return True


def main():
    os.makedirs(DIST, exist_ok=True)

    print("TimeMate 构建")
    print("  源目录:", SRC)

    html = build_html()

    # ---- 版本号：给「检查更新」用 ----
    # 版本号 = 日期 + 提交数（例如 2026.10.07+49），从 git 取；取不到就用文件时间。
    # 这样做的好处：不用手工维护版本号，也不会忘记改。
    version = ""
    try:
        import subprocess
        cnt = subprocess.run(["git", "rev-list", "--count", "HEAD"], cwd=ROOT,
                             capture_output=True, text=True, timeout=10)
        cnt = cnt.stdout.strip()
        if cnt.isdigit():
            version = time.strftime("%Y.%m.%d") + "+" + cnt
    except Exception:
        pass
    if not version:
        version = time.strftime("%Y.%m.%d+local")

    built_at = time.time_ns() // 1_000_000
    build_date = time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(built_at // 1000))
    html = html.replace("__VERSION__", version).replace("__BUILT_AT__", str(built_at))
    write(os.path.join(DIST, "index.html"), html)

    # ---- 内置课表版：dist/class/index.html ----
    # 把一份课表文件原样嵌进页面，同学点开 /class/ 就已经有课表，不用导入。
    # 必须放在上面 __VERSION__ 替换之后：这一段以前在替换之前生成，
    # 结果 dist/class/index.html 里留下 5 个字面量 __VERSION__ ——
    # /class/ 页面会显示"版本 __VERSION__"，而且"检查更新"永远提示有新版本。
    seed_path = os.path.join(ROOT, "class-seed.json")
    if os.path.isfile(seed_path):
        seed = open(seed_path, encoding="utf-8").read()
        classdir = os.path.join(DIST, "class")
        os.makedirs(classdir, exist_ok=True)
        seeded = seeded_page(html, seed)
        write(os.path.join(classdir, "index.html"), seeded)
        print("  内置课表版: dist/class/index.html（已嵌入 " +
              str(len(seed)) + " 字节课表）")
    else:
        print("  （没有 class-seed.json，跳过了内置课表版）")

    # ---- 专属页：个人页/<slug>.json → dist/u/<slug>/index.html ----
    # 给某个同学单独一个地址（/u/<slug>/），打开就是他自己的课表，零导入。
    # 来源文件放在 个人页/（已 gitignore，含真实课表）；产物在 dist/u/（同样 gitignore）。
    # slug 只用小写字母/数字/-/_，而且**不要用姓名缩写或学号** —— 路径会被别人看到。
    person_dir = os.path.join(ROOT, "个人页")
    made = []
    if os.path.isdir(person_dir):
        for fn in sorted(os.listdir(person_dir)):
            if not fn.lower().endswith(".json"):
                continue
            slug = fn[:-5]
            if not re.match(r"^[a-z0-9][a-z0-9_-]{1,30}$", slug):
                print("  跳过个人页 %s：名字只能用 a-z / 0-9 / - / _（别用姓名拼音或学号）" % fn)
                continue
            raw_text = open(os.path.join(person_dir, fn), encoding="utf-8").read()
            try:
                json.loads(raw_text)
            except Exception as e:
                print("  跳过个人页 %s：不是合法 JSON（%s）" % (fn, e))
                continue
            d = os.path.join(DIST, "u", slug)
            os.makedirs(d, exist_ok=True)
            write(os.path.join(d, "index.html"), seeded_page(html, raw_text))
            made.append(slug)
    if made:
        print("  专属页: dist/u/<slug>/index.html（%s，共 %d 个）" % ("、".join(made), len(made)))

    write(os.path.join(DIST, "version.json"), json.dumps({
        "version": version,
        "date": build_date,
        "builtAt": built_at,
        "url": "https://timemate-nightship.top",
        "download": "https://gitee.com/Nightship/timemate/raw/main/TimeMate.html",
    }, ensure_ascii=False, indent=2) + "\n")
    print("  版本号: " + version)

    write(os.path.join(ROOT, "TimeMate.html"), html)
    write(os.path.join(DIST, "manifest.webmanifest"), MANIFEST)
    write(os.path.join(DIST, "sw.js"), SW_JS)

    made = make_icons()

    size_kb = len(html.encode("utf-8")) / 1024
    print("  单文件大小: %.1f KB" % size_kb)
    print("  图标: %s" % ("已生成" if made else "跳过"))
    print("  输出: dist/index.html")
    print("        TimeMate.html")
    print("  构建时间:", build_date)


if __name__ == "__main__":
    main()
