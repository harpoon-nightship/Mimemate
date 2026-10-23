#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
TimeMate 本地服务：一个进程干两件事

  1. 把 App 静态托管出去（电脑浏览器 / 手机连同一个 WiFi 打开）
  2. 提供 POST /api/ocr —— 上传课表截图，返回识别好的 HTML 表格

这样就不需要额外再启动一个程序、也不需要往 App 里塞可执行文件：
只要 start-server.bat 起着，App「导入课表」里的「识别课表截图」按钮就能直接用。

用法：
  python ocr/server.py                 # 默认：只对本机开放，托管 ../dist
  python ocr/server.py --lan           # 同一个 WiFi 里的手机也能用（会打印局域网地址）
  python ocr/server.py --port 9000
  python ocr/server.py --root D:/path/to/dist
"""
import argparse
import json
import os
import sys
import tempfile
import threading
import time
import traceback
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
PROJECT = os.path.dirname(HERE)
sys.path.insert(0, HERE)

# 访问日志：谁连过这个服务、有没有人调过识别接口，都记在这里。
# 只记"时间 + 客户端 IP + 请求行"，不记请求内容。
# 为什么不默认绑 0.0.0.0：这个接口没有密码，绑上去等于同一个网络里的人都能用你的机器做识别。
LOGS = os.path.join(PROJECT, "logs")
ACCESS_LOG = os.path.join(LOGS, "ocr-access.log")


def lan_ips():
    """本机的局域网 IPv4 地址。

    **默认路由那张网卡的地址排第一个** —— 手机要连的就是它。
    列表里可能还有 VPN / 虚拟网卡的地址（本项目实测见过 vgate0/utun），
    手机根本到不了，照抄那个地址就会"连不上"。
    """
    out = []
    try:
        import socket
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            s.connect(("8.8.8.8", 80))   # 不真的发包，只是问系统"出门走哪张网卡"
            primary = s.getsockname()[0]
        finally:
            s.close()
        if primary and not primary.startswith("127."):
            out.append(primary)
    except Exception:
        pass
    try:
        import socket
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if ip and not ip.startswith("127.") and ip not in out:
                out.append(ip)
    except Exception:
        pass
    return out

try:
    if sys.stdout.isatty():
        sys.stdout.reconfigure(errors="replace")
    else:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

import recognize  # noqa: E402  复用识别管线

# RapidOCR 的会话不是线程安全的，识别串行处理
_ocr_lock = threading.Lock()

ROOT = os.path.join(PROJECT, "dist")
PORT = 8080


def detect_engine():
    """recognize 只在导入时把 vendor 加进 sys.path，这里要显式加一次。"""
    try:
        if recognize.VENDOR not in sys.path:
            sys.path.insert(0, recognize.VENDOR)
        import rapidocr_onnxruntime  # noqa: F401
        return "rapidocr"
    except Exception:
        return "winocr"


def run_ocr(raw: bytes, name: str = "shot.png"):
    """把上传的图片字节跑完整条识别管线，返回给前端的 JSON。"""
    suffix = os.path.splitext(name)[1] or ".png"
    fd, tmp = tempfile.mkstemp(prefix="tm_ocr_", suffix=suffix)
    os.close(fd)
    try:
        with open(tmp, "wb") as f:
            f.write(raw)

        from PIL import Image
        # 走 recognize 的统一入口：里面已经含表格线检测和"可疑格子重认"。
        # （早期这里直接调 build_structure(boxes, w, h)，漏掉了表格线参数，
        #   合并单元格的"跨几节"会判错。）
        st = recognize.recognize_image(tmp, "auto", "auto")
        engine = st["engine"]

        html_path = tmp + ".html"
        recognize.write_html(st, st["cells"], html_path)
        with open(html_path, "r", encoding="utf-8") as f:
            html = f.read()
        os.remove(html_path)

        warnings = []
        if any(bd.get("inferred") for bd in st["bands"]):
            warnings.append("有 %d 行的节次是猜的，导入后请核对" %
                            sum(1 for bd in st["bands"] if bd.get("inferred")))
        low = [c for c in st["cells"] if c["score"] < 0.85]
        if low:
            warnings.append("有 %d 个格子识别置信度偏低，预览里会标黄" % len(low))
        if st.get("repaired"):
            warnings.append("有 %d 个格子换尺度重认过，建议核对" % st["repaired"])

        return {
            "ok": True,
            "engine": engine,
            "html": html,
            "days": len(st["days"]),
            "bands": len(st["bands"]),
            "cells": len(st["cells"]),
            "warnings": warnings,
            "preview": [
                {
                    "day": st["days"][c["col"]],
                    "band": st["bands"][c["band"]]["start"],
                    "span": c["span"],
                    "text": c["text"],
                    "score": round(c["score"], 3),
                }
                for c in st["cells"]
            ],
        }
    finally:
        try:
            os.remove(tmp)
        except OSError:
            pass


# ---------------------------------------------------------------- AI 识图
#
# 和本地 OCR 的分工：本地 OCR 是"先认字、再按规则猜布局"，表格一歪就会猜错；
# 视觉模型是整张图一起看，"这是周二的连堂课、第 1-2 节、1-16 周"它能直接说出来。
# 所以 AI 那条路只负责**把图变成文字/JSON**，怎么变成课程由 App 那边的
# Importer.parseAiAnswer() 干（那部分有自测）。
#
# 接口按 OpenAI 兼容格式写，所以阿里云百炼、智谱、OpenAI、MoonShot 都能接，
# 只要填对 base_url 和 model。
# 密钥只存在本机 ocr/ai.json（已在 .gitignore 里），**不进仓库、不回显、不上报**。
DEFAULT_AI_BASE = "https://dashscope.aliyuncs.com/compatible-mode/v1"
DEFAULT_AI_MODEL = "qwen-vl-max"
AI_CONFIG = os.path.join(PROJECT, "ai.json")

AI_PROMPT = (
    "你是课表识别助手。请读出这张课程表截图里的所有课程，"
    "然后**只输出一个 JSON**，不要任何解释、不要 markdown 围栏。\n"
    '格式：{"courses":[{"name":"课程名","teacher":"老师","location":"地点",'
    '"day":1,"startPeriod":1,"span":2,"weekExpr":"1-16"}]}\n'
    "字段说明：day 是星期（1=周一 … 7=周日）；startPeriod 是开始节次（第几节）；"
    "span 是连续上几节；weekExpr 用 \"1-16\" / \"1-16单\" / \"2-16双\" / \"7,9,12,14\" 这种写法，"
    "图上写\"全学期\"就用 \"1-20\"。\n"
    "注意：连堂课（一格占两行）要写成 span=2；同一格有两门课就写成两条。\n"
    "看不清的字段留空字符串。**宁可少写，也不要编造**。"
)


def load_ai_config():
    try:
        with open(AI_CONFIG, encoding="utf-8") as f:
            cfg = json.load(f)
        return cfg if isinstance(cfg, dict) else {}
    except Exception:
        return {}


def _is_local_base(base: str) -> bool:
    """base_url 指向本机吗（本机模型服务，比如 Ollama / LM Studio，不需要 API Key）"""
    b = base or ""
    return ("//127.0.0.1" in b) or ("//localhost" in b) or ("//[::1]" in b)


def ai_status():
    cfg = load_ai_config()
    base = cfg.get("base_url") or DEFAULT_AI_BASE
    return {
        "ok": True,
        # 本机模型不需要 key，也算"已配置"
        "configured": bool(cfg.get("key")) or _is_local_base(base),
        "base_url": base,
        "model": cfg.get("model") or DEFAULT_AI_MODEL,
        "file": AI_CONFIG,
        "local": _is_local_base(base),
        # 故意不回显 key，连长度都不给
    }


def run_ai_ocr(raw: bytes, mime: str = "image/png"):
    """把截图发给视觉模型，返回它吐回来的原文（解析成课程由 App 负责）。"""
    cfg = load_ai_config()
    key = cfg.get("key")
    base = (cfg.get("base_url") or DEFAULT_AI_BASE).rstrip("/")
    local = _is_local_base(base)
    if not key and not local:
        return {"ok": False, "error": "还没配置 AI：在导入页点「AI 识图」按提示填一次就行",
                "need_config": True}
    import base64
    import urllib.request
    import urllib.error

    model = cfg.get("model") or DEFAULT_AI_MODEL
    data_url = "data:%s;base64,%s" % (mime or "image/png", base64.b64encode(raw).decode("ascii"))
    body = {
        "model": model,
        "messages": [{
            "role": "user",
            "content": [
                {"type": "text", "text": AI_PROMPT},
                {"type": "image_url", "image_url": {"url": data_url}},
            ],
        }],
        "temperature": 0,
    }
    req = urllib.request.Request(
        base + "/chat/completions",
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json",
                 # 本机模型不校验 Authorization，但多数实现要求这个头存在
                 "Authorization": "Bearer " + (key or "local")},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        detail = ""
        try:
            detail = e.read().decode("utf-8", "replace")[:300]
        except Exception:
            pass
        return {"ok": False, "error": "模型接口返回 %s：%s" % (e.code, detail)}
    except Exception as e:
        return {"ok": False, "error": "连不上模型接口：%s（检查 base_url 和网络）" % e}

    try:
        text = payload["choices"][0]["message"]["content"]
    except Exception:
        return {"ok": False, "error": "模型返回的结构看不懂：%s" % json.dumps(payload)[:200]}
    if isinstance(text, list):        # 有些实现会把 content 拆成段落数组
        text = "".join([p.get("text", "") if isinstance(p, dict) else str(p) for p in text])
    return {"ok": True, "text": text, "model": model}


class Handler(SimpleHTTPRequestHandler):
    server_version = "TimeMate/1.1"

    def __init__(self, *args, **kwargs):
        kwargs["directory"] = ROOT
        super().__init__(*args, **kwargs)


    # ---- 跨域：App 可能是 file:// 打开的，也可能是别的端口 ----
    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "*")
        self.send_header("Access-Control-Allow-Methods", "POST, GET, OPTIONS")
        # Chrome 的「私有网络访问」限制：https 网页去连本机 127.0.0.1 时，
        # 浏览器会先发预检，要求服务端明确同意。没有这一行，
        # 「网上那份 TimeMate」就连不上本地识别服务（本地 file:// 打开却没问题）。
        self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Access-Control-Max-Age", "86400")

    def _json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self._cors()
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_POST(self):
        path = self.path.split("?")[0]
        if path == "/api/ai":
            # 保存 AI 配置（base_url / model / key）。**只写在本机**，不回显密钥。
            try:
                n = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                n = 0
            try:
                cfg = json.loads(self.rfile.read(n).decode("utf-8")) if n else {}
            except Exception:
                self._json({"ok": False, "error": "配置不是合法 JSON"}, 400)
                return
            cur = load_ai_config()
            merged = {
                "base_url": str(cfg.get("base_url") or cur.get("base_url") or DEFAULT_AI_BASE).strip(),
                "model": str(cfg.get("model") or cur.get("model") or DEFAULT_AI_MODEL).strip(),
                "key": str(cfg.get("key") or cur.get("key") or "").strip(),
            }
            try:
                with open(AI_CONFIG, "w", encoding="utf-8") as f:
                    json.dump(merged, f, ensure_ascii=False, indent=2)
                os.chmod(AI_CONFIG, 0o600)      # 只有自己能读
            except Exception as e:
                self._json({"ok": False, "error": "写入配置失败：%s" % e}, 500)
                return
            self._json(ai_status())
            return
        if path == "/api/ai-ocr":
            try:
                n = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                n = 0
            if n <= 0:
                self._json({"ok": False, "error": "没有收到图片数据"}, 400)
                return
            raw = self.rfile.read(n)
            mime = self.headers.get("Content-Type") or "image/png"
            try:
                res = run_ai_ocr(raw, mime)
            except Exception as e:
                traceback.print_exc()
                res = {"ok": False, "error": "%s: %s" % (type(e).__name__, e)}
            self._json(res)
            return
        if path != "/api/ocr":
            self._json({"ok": False, "error": "unknown endpoint"}, 404)
            return
        try:
            n = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            n = 0
        if n <= 0:
            self._json({"ok": False, "error": "没有收到图片数据"}, 400)
            return
        raw = self.rfile.read(n)
        name = self.headers.get("X-Filename") or "shot.png"
        try:
            with _ocr_lock:
                res = run_ocr(raw, name)
        except Exception as e:
            traceback.print_exc()
            res = {"ok": False, "error": "%s: %s" % (type(e).__name__, e)}
        self._json(res)

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/api/ping":
            self._json({"ok": True, "app": "TimeMate", "engine": detect_engine()})
            return
        if path == "/api/ai":
            self._json(ai_status())
            return
        return super().do_GET()

    def end_headers(self):
        # 静态资源也别缓存，改完刷新就能看到
        if not self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def log_message(self, fmt, *args):
        msg = fmt % args
        try:
            os.makedirs(LOGS, exist_ok=True)
            # 简单轮转：超过 2 MB 就挪成 .1，别让它悄悄长到几百 MB
            if os.path.isfile(ACCESS_LOG) and os.path.getsize(ACCESS_LOG) > 2 * 1024 * 1024:
                os.replace(ACCESS_LOG, ACCESS_LOG + ".1")
            with open(ACCESS_LOG, "a", encoding="utf-8") as f:
                f.write("%s  %s  %s\n" % (time.strftime("%Y-%m-%d %H:%M:%S"),
                                          self.client_address[0], msg))
        except Exception:
            pass          # 记日志失败不能影响服务本身
        if "/api/ocr" in msg or "POST" in msg:
            sys.stderr.write("  %s\n" % msg)


def main():
    global ROOT, PORT
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=0,
                    help="0 = 用固定的 8765（被占用时往后找）")
    ap.add_argument("--root", default=ROOT)
    ap.add_argument("--bind", default="127.0.0.1",
                    help="绑哪个地址：默认 127.0.0.1（只有本机能连）；0.0.0.0 = 局域网也能连")
    ap.add_argument("--lan", action="store_true",
                    help="让同一个 WiFi 里的手机也能用（等于 --bind 0.0.0.0；这个接口没有密码，只在可信网络里用）")
    args = ap.parse_args()
    if args.lan:
        args.bind = "0.0.0.0"
    ROOT = os.path.abspath(args.root)

    if not os.path.isfile(os.path.join(ROOT, "index.html")):
        print("  [!] %s 里没有 index.html，先跑 python build.py" % ROOT)

    engine = "RapidOCR（准确率高）" if detect_engine() == "rapidocr" \
        else "Windows 自带 OCR（零安装兜底，准确率低一些）"

    # 端口不能被别人占着。Windows 默认允许"0.0.0.0:P"和别人的"127.0.0.1:P"并存，
    # 那样本机浏览器会优先走到对方（Steam 的调试端口就是 127.0.0.1:8080），
    # 于是打开看到的是别人的页面。所以这里显式独占绑定，冲突就换端口。
    #
    # 默认端口固定成 8765：浏览器的 localStorage 按 协议+主机+端口 隔离，
    # 端口换来换去等于换了一个"数据仓库"，用户会以为课表丢了。
    class ExclusiveServer(ThreadingHTTPServer):
        allow_reuse_address = False

    CANONICAL = 8765
    starts = [args.port] if args.port else list(range(CANONICAL, CANONICAL + 40))
    httpd = None
    for i, p in enumerate(starts):
        try:
            httpd = ExclusiveServer((args.bind, p), Handler)
            PORT = p
            if args.port and i > 0:
                print("  [!] 端口 %d 被占用，改用 %d" % (starts[0], p))
            break
        except OSError:
            continue
    if httpd is None:
        print("  [x] %d~%d 都绑不上，换一个：python ocr/server.py --port 9000"
              % (CANONICAL, CANONICAL + 39))
        return 1
    if not args.port and PORT != CANONICAL:
        print("  [!] 固定端口 %d 被占用，改用 %d" % (CANONICAL, PORT))
        print("      注意：浏览器按地址分开存数据，这个地址里可能不是你的课表。")
        print("      想合并数据：旧地址里「设置 → 导出备份」，再到新地址「导入」。")

    print("")
    print("  TimeMate 本地服务已启动")
    print("  ---------------------------------------------")
    print("  App      : http://127.0.0.1:%d/" % PORT)
    print("  识别引擎 : %s" % engine)
    print("  识别接口 : POST http://127.0.0.1:%d/api/ocr" % PORT)
    print("  访问日志 : %s" % ACCESS_LOG)
    print("")
    if args.bind == "0.0.0.0":
        for ip in lan_ips():
            print("  手机打开 : http://%s:%d/   （需连同一个 WiFi）" % (ip, PORT))
        print("")
        print("  ⚠ 局域网模式：同一个网络里的**任何人都能**访问这个服务和识别接口")
        print("    （接口没有密码）。只在可信网络里开，不用了就把窗口关掉。")
    else:
        print("  只对本机开放（默认）：别的设备连不上，识别也照常可用。")
        print("  想让同一个 WiFi 里的手机也能用：")
        print("    双击 start-server-lan.bat   或   python ocr/server.py --lan")
    print("  按 Ctrl+C 停止。")
    print("")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n  已停止")
    return 0


if __name__ == "__main__":
    main()
