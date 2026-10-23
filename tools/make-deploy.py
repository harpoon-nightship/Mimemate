#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
部署前自检 + 打包

做三件事：
  1. 检查 dist/ 是不是真的能当 PWA 部署（manifest 字段、图标尺寸、离线注册、无外链）
  2. 把要上传的文件复制到 上传用/，并附一份操作说明
  3. 打成 上传用.zip —— 拖给 Cloudflare 的就是它

为什么要自检：能不能"安装成 App"依赖一堆细节（manifest 字段、图标像素尺寸、
Service Worker 是否注册）。这些错了浏览器**不会报错**，只是默默不给你安装入口，
很难发现。所以做成脚本一次查清。

为什么 zip 也要脚本化：这一步以前是手工"把 上传用/ 压成 上传用.zip"，
最容易漏 —— 漏了就会把上一次的旧包拖上去，线上还是旧版本。

用法：
  python tools/make-deploy.py
"""
import json
import os
import re
import shutil
import struct
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
DIST = os.path.join(ROOT, "dist")
OUT = os.path.join(ROOT, "上传用")

FILES = ["index.html", "manifest.webmanifest", "sw.js", "icon-192.png", "_headers", "version.json", "class", "icon-512.png"]

# 可选目录：有就一起打包，没有也不算错。
#   u/  = 专属页（build.py 由 个人页/<slug>.json 生成），给某个同学单独一个地址 /u/<slug>/
OPTIONAL_DIRS = ["u"]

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


def main():
    print("")
    print("TimeMate 部署自检")
    print("  ---------------------------------------------")

    # ---------- 1. 文件齐全 ----------
    print("\n[1/4] 文件齐全")
    for name in FILES + OPTIONAL_DIRS:
        p = os.path.join(DIST, name)
        if name in OPTIONAL_DIRS and not os.path.exists(p):
            continue      # 可选目录：没有专属页也很正常
        check(os.path.exists(p), "%s 存在" % name)
    if bad:
        print("\n  缺少文件就先跑一次：python build.py")
        return 1

    # ---------- 2. manifest ----------
    print("\n[2/4] manifest（决定能不能装成 App）")
    try:
        man = json.load(open(os.path.join(DIST, "manifest.webmanifest"), encoding="utf-8"))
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
        p = os.path.join(DIST, ic.get("src", ""))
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
    html = open(os.path.join(DIST, "index.html"), encoding="utf-8").read()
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
    external = [u for u in urls
                if "127.0.0.1" not in u and "localhost" not in u
                and "w3.org" not in u and OWN not in u
                and "gitee.com/Nightship/timemate" not in u]   # 自己的仓库（反馈入口）
    check(not external, "除了自己的站点，没有别的外部地址", ", ".join(sorted(external)[:3]))
    check("timemate.state.v1" in html, "数据存储逻辑在里面（确认是完整构建）")

    # ---------- 4. Service Worker ----------
    print("\n[4/4] Service Worker")
    sw = open(os.path.join(DIST, "sw.js"), encoding="utf-8").read()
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
    print("  全部通过（%d 项）✓ 可以上传" % ok_count)

    # ---------- 打包 ----------
    if os.path.isdir(OUT):
        shutil.rmtree(OUT)
    os.makedirs(OUT)
    total = 0
    for name in FILES + OPTIONAL_DIRS:
        src = os.path.join(DIST, name)
        if name in OPTIONAL_DIRS and not os.path.exists(src):
            continue
        dst = os.path.join(OUT, name)
        if os.path.isdir(src):
            if os.path.isdir(dst):
                shutil.rmtree(dst)
            shutil.copytree(src, dst)
            # class/ 这种目录也要算进总大小，否则说明里写的 KB 是错的
            for dp, _dns, fns in os.walk(dst):
                for fn in fns:
                    total += os.path.getsize(os.path.join(dp, fn))
            continue
        shutil.copy2(src, dst)
        total += os.path.getsize(src)

    # 专属页清单（只用于说明文字）
    uds = []
    _up = os.path.join(DIST, "u")
    if os.path.isdir(_up):
        uds = sorted(d for d in os.listdir(_up) if os.path.isdir(os.path.join(_up, d)))

    readme = """TimeMate 部署包
================

这个文件夹里的 {n} 项就是全部要上传的东西（共 {kb} KB）：

  index.html              应用本体
  manifest.webmanifest    名字/图标/独立窗口（安装成 App 靠它）
  sw.js                   Service Worker（离线可用 + 可安装）
  icon-192.png            图标
  icon-512.png            图标
  _headers                manifest 的 MIME 修正 + 关缓存（少了这条手机上装不了 App）
  version.json            「检查更新」要读它
  class/                  内置课表版：同学点开 /class/ 就有课表，零导入
{u_line}
同级目录下的 上传用.zip 就是这一整套，拖给托管平台即可。

不要上传整个项目，也不要上传 ocr/vendor（那是 250 MB 的 Python 依赖，托管平台用不上）。

怎么传
------
挑一个平台，把 zip 拖进去（首页必须是 index.html）：

  1. Cloudflare Workers/Pages  免费；要绑自己的域名，国内才访问得了
                               （默认的 *.workers.dev 在国内被 DNS 污染，打不开 ✗）
  2. 腾讯云 EdgeOne Pages      国内厂商的同类服务，速度快，需实名
  3. 学校/实验室服务器          丢进 web 目录即可
  4. 直接发文件                零成本、立刻可用，只是手机上不能"添加到主屏幕"

  注意：Gitee Pages 已经停服（2026-10-07 实测），那条路走不通了。

传完用手机打开网址，今日页顶部会出现「可以把 TimeMate 装到桌面」，点安装即可。

四个注意点
----------
1. 数据按网址隔离：挂上去是一套新数据。要把现有课表搬过去，先在旧地址
   「设置 → 导出备份」，再到新网址「设置 → 从文件导入」。
2. 截图识别靠电脑上的本地服务，手机上用不了（用「粘贴教务系统的课表」导入即可）。
3. 网址公开，谁都能打开；但你的课表/任务只存在你自己浏览器里，别人看不到。
4. 以后改了代码：重新跑 python build.py，再把这个文件夹里的文件重传一次。
   刷新即见新版（Service Worker 对页面用的是"网络优先"）。

详见 docs/部署到网上.md
""".format(n=len(FILES), kb=round(total / 1024),
           u_line=("  u/<slug>/               专属页：某个人点开 /u/<slug>/ 就有他自己的课表" +
                   "（" + str(len(uds)) + " 个）" if uds else ""))

    with open(os.path.join(OUT, "上传说明.txt"), "w", encoding="utf-8") as f:
        f.write(readme)

    # ---------- 打成 zip ----------
    # 相对 上传用/ 存路径：这样拖上去 index.html 正好在站点根目录，
    # 而不是多一层 "上传用/" 目录（那会让首页变成 /上传用/，站点直接白屏）。
    zip_path = os.path.join(ROOT, "上传用.zip")
    if os.path.isfile(zip_path):
        os.remove(zip_path)
    n_files = 0
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as z:
        for dirpath, _dirs, filenames in os.walk(OUT):
            for fn in sorted(filenames):
                full = os.path.join(dirpath, fn)
                z.write(full, os.path.relpath(full, OUT).replace(os.sep, "/"))
                n_files += 1

    print("\n  已打包到：上传用/（%d 个文件，共 %.0f KB）" % (n_files, total / 1024))
    print("  说明文件：上传用/上传说明.txt")
    print("  要上传的：上传用.zip（%.0f KB）—— 直接拖给托管平台就行"
          % (os.path.getsize(zip_path) / 1024))
    print("")
    return 0


if __name__ == "__main__":
    sys.exit(main())