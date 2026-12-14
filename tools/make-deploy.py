#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
部署前自检 + 打包

检查 dist/ 里的静态 PWA 文件，只将允许的文件打入公开部署包。
预置课表页面留在本地，公开包始终按文件清单从头生成。

用法：
  python tools/make-deploy.py
  python tools/make-deploy.py --cloud-config <项目配置.json>
  python tools/make-deploy.py --cloud-config <项目配置.json> --cloud-worker
"""
import argparse
import base64
import hashlib
import json
import os
import re
import runpy
import shutil
import struct
import sys
from tempfile import TemporaryDirectory
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
DIST = os.path.join(ROOT, "dist")
ZIP_NAME = "TimeMate-公开部署版.zip"
UPLOAD_ZIP_NAME = "上传用.zip"
CLOUD_ZIP_NAME = "TimeMate-云同步验收包.zip"
WORKER_ZIP_NAME = "TimeMate-同域云同步验收包.zip"
FILES = ("index.html", "manifest.webmanifest", "sw.js", "icon-192.png", "icon-512.png", "_headers", "version.json")

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

ok_count = 0
bad = []


def check(cond, label, detail=""):
    global ok_count
    if cond:
        ok_count += 1
        print("  [ok] %s" % label)
    else:
        bad.append(label + (("  → " + detail) if detail else ""))
        print("  [!!] %s%s" % (label, ("  → " + detail) if detail else ""))
    return cond


def png_size(path):
    """读 PNG 头部拿宽高（不依赖 Pillow）"""
    with open(path, "rb") as f:
        head = f.read(24)
    if head[:8] != b"\x89PNG\r\n\x1a\n":
        return None
    w, h = struct.unpack(">II", head[16:24])
    return (w, h)


def worker_content_security_policy(html):
    # build.py emits plain inline script elements in the single-file app.
    blocks = re.findall(r"<script>(.*?)</script>", html.replace("\r\n", "\n").replace("\r", "\n"), re.S)
    hashes = [
        "'sha256-" + base64.b64encode(hashlib.sha256(block.encode("utf-8")).digest()).decode("ascii") + "'"
        for block in blocks
    ]
    return "; ".join((
        "default-src 'none'",
        "script-src " + (" ".join(hashes) if hashes else "'none'"),
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "worker-src 'self'",
        "manifest-src 'self'",
        "connect-src 'self' https://timemate-nightship.top http://127.0.0.1:*",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'",
    ))


def main(dist=None, cloud=None, cloud_worker=False):
    dist = DIST if dist is None else dist
    print("")
    print("TimeMate 部署自检")
    print("  ---------------------------------------------")

    # ---------- 1. 文件齐全 ----------
    print("\n[1/4] 文件齐全")
    for name in FILES:
        p = os.path.join(dist, name)
        check(os.path.isfile(p) and not os.path.islink(p), "%s 是普通文件" % name)
    if bad:
        print("\n  缺少文件就先跑一次：python build.py")
        return 1

    # ---------- 2. manifest ----------
    print("\n[2/4] manifest（决定能不能装成 App）")
    try:
        with open(os.path.join(dist, "manifest.webmanifest"), encoding="utf-8") as manifest:
            man = json.load(manifest)
    except Exception as e:
        check(False, "manifest 是合法 JSON", str(e))
        return 1
    check(True, "manifest 是合法 JSON")
    check(bool(man.get("name")), "有 name")
    check(bool(man.get("short_name")), "有 short_name")
    check(man.get("start_url") in ("./", "./index.html", "index.html", "/"),
          "start_url 指向应用首页", str(man.get("start_url")))
    check(man.get("display") in ("standalone", "fullscreen", "minimal-ui"),
          "display 是独立窗口模式", str(man.get("display")))
    check(bool(man.get("theme_color")) and bool(man.get("background_color")),
          "有 theme_color / background_color")

    icons = man.get("icons") or []
    sizes = set()
    for ic in icons:
        p = os.path.join(dist, ic.get("src", ""))
        if not check(os.path.isfile(p), "图标文件存在：%s" % ic.get("src")):
            continue
        real = png_size(p)
        want = ic.get("sizes", "")
        if real and want:
            sizes.add(want)
            check("%dx%d" % real == want, "图标实际像素与声明一致：%s（%dx%d）" % (want, real[0], real[1]))
    check("192x192" in sizes, "提供了 192x192 图标（Android 桌面必需）")
    check("512x512" in sizes, "提供了 512x512 图标（启动画面/商店用）")

    # ---------- 3. index.html ----------
    print("\n[3/4] index.html")
    with open(os.path.join(dist, "index.html"), encoding="utf-8", newline="") as homepage:
        html = homepage.read()
    if cloud_worker:
        csp_header = "  Content-Security-Policy: " + worker_content_security_policy(html)
        # Cloudflare rejects _headers lines over 2,000 characters.
        check(len(csp_header) <= 2000 and "'sha256-" in csp_header, "Worker 首页的脚本限制符合响应头长度限制")
    check(not re.search(r"\bwindow\s*\.\s*__TM_SEED\s*=(?!=)", html),
          "首页没有嵌入预置课表")
    credential = re.compile(
        r"sb_(?:secret|publishable)_[A-Za-z0-9_-]{16,}"
        r"|-----BEGIN [A-Z ]*PRIVATE KEY-----"
        r"|eyJ[A-Za-z0-9_-]{25,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}"
    )
    allowed_keys = [cloud["publishableKey"]] if cloud and not cloud_worker else []
    check(credential.findall(html) == allowed_keys, "首页密钥仅限本次配置允许的 Publishable key")
    check('rel="manifest"' in html, "页面里引用了 manifest")
    check("serviceWorker.register" in html, "页面里注册了 Service Worker（离线 + 可安装的前提）")
    check("<title>" in html, "有标题")
    # 外链：只允许回环地址（本机识别服务）和自己的站点（版本检查）。
    # 真正要防的是"会自动加载的外部资源"——它们会让离线失效，还可能被墙。
    # 分三类查，比"一律禁止 http 字样"更准：
    #   ① 自动加载的资源（script src / link href=http / img src=http / @import）→ 严禁
    #   ② 统计、广告、CDN 关键词 → 严禁
    #   ③ 其它外部地址（比如 <a href> 链接、检查更新用的 version.json）→ 只允许自己的站
    OWN = "timemate-nightship.top"
    auto_refs = re.findall(
        r"<script[^>]+src\s*=\s*[\"']https?:|<link[^>]+href\s*=\s*[\"']https?:"
        r"|<img[^>]+src\s*=\s*[\"']https?:|@import\s+url\([\"']?https?:", html, re.I)
    check(not auto_refs, "没有自动加载的外部资源（离线可用、不会被墙）", " | ".join(auto_refs[:2]))

    tracker_kw = re.findall(
        r"fonts\.googleapis|cdn\.jsdelivr|unpkg\.com|cdnjs\.|googletagmanager"
        r"|google-analytics|hm\.baidu\.com|adsbygoogle", html, re.I)
    check(not tracker_kw, "没有统计 / 广告 / CDN 脚本", " | ".join(tracker_kw[:3]))

    urls = set(re.findall(r"https?://[^\s\"'<>)]+", html))
    allowed_urls = {"http://jwxt.gdufe.edu.cn", "https://imy.gdufe.edu.cn/"}
    if cloud:
        allowed_urls.add(cloud["url"])
    external = [u for u in urls
                if "127.0.0.1" not in u and "localhost" not in u
                and "w3.org" not in u and OWN not in u
                and "gitee.com/Nightship/timemate" not in u
                and u not in allowed_urls]
    check(not external, "外部地址仅包含自己的站点和指定教务入口", ", ".join(sorted(external)[:3]))
    check("timemate.state.v1" in html, "数据存储逻辑在里面（确认是完整构建）")

    # ---------- 4. Service Worker ----------
    print("\n[4/4] Service Worker")
    with open(os.path.join(dist, "sw.js"), encoding="utf-8") as worker:
        sw = worker.read()
    check("addEventListener('install'" in sw, "有 install 事件（预缓存）")
    check("addEventListener('fetch'" in sw, "有 fetch 事件（可安装条件之一）")
    check("caches.open" in sw, "用了 Cache Storage")
    check("'./index.html'" in sw or '"./index.html"' in sw, "缓存里包含 index.html")

    print("\n  ---------------------------------------------")
    if bad:
        print("  发现问题 %d 个，先别上传：" % len(bad))
        for b in bad:
            print("    - " + b)
        return 1
    # Write a new archive beside the destination so validation can fail without
    # deleting the previous artifact or reading anything from the old upload folder.
    output_name = WORKER_ZIP_NAME if cloud_worker else CLOUD_ZIP_NAME if cloud else ZIP_NAME
    asset_root = "public/" if cloud_worker else ""
    expected_names = tuple(asset_root + name for name in FILES)
    with TemporaryDirectory(prefix="timemate-deploy-", dir=ROOT) as temp:
        staging_zip = os.path.join(temp, output_name)
        with zipfile.ZipFile(staging_zip, "w", zipfile.ZIP_DEFLATED) as archive:
            for name in FILES:
                path = os.path.join(dist, name)
                if cloud_worker and name == "_headers":
                    with open(path, encoding="utf-8") as base_headers:
                        headers = base_headers.read().rstrip() + "\n"
                    for page in ("/", "/index.html"):
                        headers += "\n" + page + "\n" + csp_header + "\n"
                    archive.writestr(asset_root + name, headers)
                else:
                    archive.write(path, asset_root + name)
            if cloud_worker:
                archive.write(os.path.join(ROOT, "cloudflare", "timemate-worker.mjs"), "worker.mjs")
                archive.writestr("wrangler.json", json.dumps({
                    "name": "timemate-cloud-preview",
                    "main": "worker.mjs",
                    "compatibility_date": "2026-11-18",
                    "assets": {
                        "directory": "./public",
                        "binding": "ASSETS",
                        "run_worker_first": ["/api/timemate-cloud/*"]
                    },
                    "vars": {
                        "SUPABASE_URL": cloud["url"],
                        "SUPABASE_PUBLISHABLE_KEY": cloud["publishableKey"]
                    }
                }, indent=2) + "\n")
                expected_names += ("worker.mjs", "wrangler.json")
        with zipfile.ZipFile(staging_zip) as archive:
            if tuple(archive.namelist()) != expected_names or archive.testzip() is not None:
                print("  压缩包完整性检查失败")
                return 1
            if archive.read(asset_root + "index.html") != html.encode("utf-8"):
                print("  首页在打包过程中变化，请重新构建")
                return 1
        if not cloud:
            alias = os.path.join(temp, UPLOAD_ZIP_NAME)
            shutil.copyfile(staging_zip, alias)
            os.replace(alias, os.path.join(ROOT, UPLOAD_ZIP_NAME))
        os.replace(staging_zip, os.path.join(ROOT, output_name))

    print("  全部通过（%d 项）" % ok_count)
    if cloud:
        print("  云同步验收包：%s（%d 个文件）" % (output_name, len(expected_names)))
    else:
        print("  公开包：%s（%d 个文件），另存为 %s" % (UPLOAD_ZIP_NAME, len(FILES), ZIP_NAME))
        print("  请上传新生成的压缩包。dist/ 或早期打包目录可能含预置课表。")
    return 0


def build_cloud_package(config_file, cloud_worker=False):
    try:
        with open(config_file, encoding="utf-8-sig") as config:
            cloud = json.load(config)
    except (OSError, ValueError):
        print("  无法读取云同步 JSON 配置")
        return 1
    if (not isinstance(cloud, dict) or set(cloud) != {"url", "publishableKey"}
            or not isinstance(cloud["url"], str)
            or not re.fullmatch(r"https://[a-z0-9-]+\.supabase\.co/?", cloud["url"])
            or not isinstance(cloud["publishableKey"], str)
            or not re.fullmatch(r"sb_publishable_[A-Za-z0-9_-]{16,}", cloud["publishableKey"])):
        print("  云同步配置只能包含 Supabase 项目网址和 Publishable key")
        return 1
    cloud["url"] = cloud["url"].rstrip("/")
    builder = runpy.run_path(os.path.join(ROOT, "build.py"))["main"]
    # Build in a clean directory so real timetable presets and old output are absent.
    with TemporaryDirectory(prefix="tmp-timemate-cloud-", dir=ROOT) as temp:
        dist = os.path.join(temp, "dist")
        builder.__globals__.update(ROOT=temp, DIST=dist)
        builder()
        for name in ("_headers", "icon-192.png", "icon-512.png"):
            if not os.path.isfile(os.path.join(dist, name)):
                shutil.copy2(os.path.join(DIST, name), dist)
        homepage = os.path.join(dist, "index.html")
        html = builder.__globals__["read"](homepage)
        marker = "<!-- CloudDemoConfig -->"
        if html.count(marker) != 1:
            print("  找不到唯一的云同步配置位置")
            return 1
        config = json.dumps({"url": cloud["url"], "sameOrigin": True, "demo": False}
                            if cloud_worker else dict(cloud, demo=False))
        builder.__globals__["write"](homepage, html.replace(marker, f"<script>CloudConfig = {config};</script>"))
        return main(dist, cloud, cloud_worker)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cloud-config", metavar="JSON")
    parser.add_argument("--cloud-worker", action="store_true", help="生成 Cloudflare Worker 同域验收包")
    args = parser.parse_args()
    if args.cloud_worker and not args.cloud_config:
        parser.error("--cloud-worker 需要 --cloud-config")
    sys.exit(build_cloud_package(args.cloud_config, args.cloud_worker) if args.cloud_config else main())
