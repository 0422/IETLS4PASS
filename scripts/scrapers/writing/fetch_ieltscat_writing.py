# -*- coding: utf-8 -*-
"""
导出新东方雅思写作（ieltscat.xdf.cn/practice/write/task1|task2）的分类真题。

按站点自己的分类落盘：
  Task 1 -> 线型图 / 柱状图 / 流程图 / 饼型图 / 表格 / 地图 / 拼图
  Task 2 -> 利弊分析 / 是否同意 / 说明文 / 双边讨论（并附话题标签）

每道题一个 JSON：题干（含图表图片，已本地化）+ 写作范文（含 Band 分）+ 原始结构。
可选用 --html 生成浏览器可读版。

用法：
    py fetch_ieltscat_writing.py --probe
    py fetch_ieltscat_writing.py                 # 全量（默认输出到 library/banks/writing）
    py fetch_ieltscat_writing.py --task 1        # 只导 Task 1
    py fetch_ieltscat_writing.py --html          # 同时生成 HTML
"""
import argparse
import hashlib
import http.client
import html as html_lib
import json
import os
import random
import re
import ssl
import sys
from pathlib import Path
import time
import urllib.parse
import urllib.request

BASE = "https://ieltscat.xdf.cn"
HOST = "ieltscat.xdf.cn"
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36")
HERE = os.path.dirname(os.path.abspath(__file__))
# 脚本在 scripts/scrapers/writing/，运行题库默认写回 library/banks/writing。
DEFAULT_OUT = os.path.abspath(os.path.join(HERE, "..", "..", "..", "library", "banks", "writing"))

# 2027-01-11：结构化写作题、浏览预览与原始响应分开存放。
sys.path.insert(0, os.path.dirname(HERE))
from scraper_paths import PROJECT, cookie_file, export_html

DEFAULT_ARCHIVE = PROJECT / "library" / "archive" / "剑雅真题" / "Writing" / "scraper-exports"

# 站点分类（顺序与页面一致）
CATS_T1 = [
    ("1303", "线型图"), ("1304", "柱状图"), ("1305", "流程图"), ("1306", "饼型图"),
    ("1307", "表格"), ("1308", "地图"), ("1364", "拼图"),
]
CATS_T2 = [("1309", "利弊分析"), ("1310", "是否同意"), ("1311", "说明文"), ("1365", "双边讨论")]
TOPICS_T2 = [("1312", "环境类"), ("1313", "政府类"), ("1314", "教育类"),
             ("1315", "媒体类"), ("1316", "社会生活类"), ("1317", "犯罪类")]


# ---------------------------------------------------------------- 网络
def normalize_cookie(raw):
    s = (raw or "").strip()
    if not s:
        return ""
    m = re.search(r"""-H\s+(['"])Cookie:\s*(.*?)\1""", s, re.I | re.S)
    if m:
        return " ".join(m.group(2).split())
    m = re.search(r"""Cookie:\s*(.+?)(?:['"]|$|\^)""", s, re.I | re.S)
    if m:
        return " ".join(m.group(1).split()).strip("'\"")
    return " ".join(s.split()).strip("'\"")


class Client(object):
    """直连 + 复用 HTTPS 连接。不要走系统代理：国内站点会被拖慢几十倍。"""

    def __init__(self, cookie="", delay=(0.2, 0.5), retries=3, timeout=40):
        self.cookie = normalize_cookie(cookie)
        self.delay = delay
        self.retries = retries
        self.timeout = timeout
        self.failures = []
        self._conn = None

    def _headers(self, referer="/practice/write/task1"):
        h = {
            "User-Agent": UA,
            "FromURL": HOST,
            "Origin": BASE,
            "Referer": BASE + referer,
            "Accept": "application/json, text/plain, */*",
            "X-Requested-With": "XMLHttpRequest",
            "Accept-Language": "zh-CN,zh;q=0.9",
            "Connection": "keep-alive",
        }
        if self.cookie:
            h["Cookie"] = self.cookie
        return h

    def _conn_(self):
        if self._conn is None:
            self._conn = http.client.HTTPSConnection(
                HOST, 443, timeout=self.timeout, context=ssl.create_default_context())
        return self._conn

    def close(self):
        if self._conn is not None:
            try:
                self._conn.close()
            except Exception:
                pass
            self._conn = None

    def call(self, path, data=None, referer="/practice/write/task1"):
        sep = "&" if "?" in path else "?"
        path = path + sep + "_t=%d" % int(time.time() * 1000)
        body = None
        method = "GET"
        h = self._headers(referer)
        if data is not None:
            body = urllib.parse.urlencode(data).encode("utf-8")
            method = "POST"
            h["Content-Type"] = "application/x-www-form-urlencoded; charset=UTF-8"

        last = None
        for attempt in range(self.retries):
            try:
                conn = self._conn_()
                conn.request(method, path, body=body, headers=h)
                resp = conn.getresponse()
                payload = resp.read()
                if resp.status >= 400:
                    raise IOError("HTTP %s" % resp.status)
                try:
                    return json.loads(payload.decode("utf-8"))
                except ValueError:
                    return {"_raw": payload.decode("utf-8", "replace")}
            except Exception as e:
                last = "%s: %s" % (type(e).__name__, e)
                self.close()
            time.sleep(1.0 * (attempt + 1) + random.random())
        self.failures.append((path, last))
        return {"_error": last}

    def pause(self):
        time.sleep(random.uniform(*self.delay))


def is_login_error(r):
    return isinstance(r, dict) and (r.get("status") == 42 or "非法请求" in str(r.get("message")))


# ---------------------------------------------------------------- 文本 / 图片
def clean_text(s):
    if s is None:
        return ""
    if not isinstance(s, str):
        try:
            s = json.dumps(s, ensure_ascii=False)
        except Exception:
            s = str(s)
    s = html_lib.unescape(s)
    s = re.sub(r"<[^>]+>", " ", s)
    s = s.replace("\u00a0", " ")
    s = re.sub(r"[ \t\r]+", " ", s)
    s = re.sub(r"\n\s*\n\s*\n+", "\n\n", s)
    return s.strip()


_DIRECT = urllib.request.build_opener(urllib.request.ProxyHandler({}))
_IMG_TAG = re.compile(r'(<img[^>]*?\ssrc=)(["\'])([^"\']+)\2', re.I)
_IMG_EXT = (".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg")


def _abs_url(u):
    u = (u or "").strip()
    if not u or u.startswith("data:"):
        return None
    if u.startswith("//"):
        return "https:" + u
    if u.startswith("/"):
        return BASE + u
    if u.startswith(("http://", "https://")):
        return u
    return None


def download(url, dest):
    if os.path.exists(dest) and os.path.getsize(dest) > 512:
        return dest
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    tmp = dest + ".part"
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Referer": BASE + "/"})
    try:
        with _DIRECT.open(req, timeout=120) as resp, open(tmp, "wb") as f:
            while True:
                b = resp.read(1 << 16)
                if not b:
                    break
                f.write(b)
        os.replace(tmp, dest)
        return dest
    except Exception:
        if os.path.exists(tmp):
            os.remove(tmp)
        return None


def localize_images(html, folder, stem):
    """把 html 里的 <img src> 下载到 folder/stem_files/，返回 (新html, [{url,file}])。"""
    if not html or "<img" not in html.lower():
        return html, []
    got = []
    for m in _IMG_TAG.finditer(html):
        orig = m.group(3)
        absu = _abs_url(orig)
        if not absu:
            continue
        ext = os.path.splitext(urllib.parse.urlparse(absu).path)[1].lower()
        if ext not in _IMG_EXT:
            ext = ".png"
        name = "img_%s%s" % (hashlib.md5(absu.encode("utf-8")).hexdigest()[:10], ext)
        dest = os.path.join(folder, "%s_files" % stem, name)
        if download(absu, dest):
            rel = os.path.relpath(dest, folder).replace("\\", "/")
            html = html.replace(orig, rel)
            got.append({"url": absu, "file": rel})
        else:
            got.append({"url": absu, "file": None})
    return html, got


# ---------------------------------------------------------------- 解析
def parse_blocks(content_list):
    out = []
    for c in content_list or []:
        raw = c.get("content")
        obj = {}
        if isinstance(raw, str):
            try:
                obj = json.loads(raw)
            except Exception:
                obj = {}
        elif isinstance(raw, dict):
            obj = raw
        html = obj.get("title") or ""
        if not isinstance(html, str):
            html = json.dumps(html, ensure_ascii=False)
        out.append({
            "pageId": c.get("pageId"),
            "sctype": obj.get("sctype") or c.get("type"),
            "kind": obj.get("name"),
            "html": html,
            "text": clean_text(html),
        })
    return out


def parse_model_answer(doc_list):
    """docList[code=9] = 写作范文（可能多段）。"""
    out = []
    for doc in doc_list or []:
        if str(doc.get("code")) != "9":
            continue
        for item in doc.get("list") or []:
            body = (item or {}).get("body")
            if isinstance(body, str) and body.strip():
                band = re.search(r"Band\s*([\d.]+)", clean_text(body), re.I)
                out.append({
                    "html": body,
                    "text": clean_text(body),
                    "band": band.group(1) if band else None,
                })
    return out


# ---------------------------------------------------------------- HTML
_TPL = """<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>%(title)s</title><style>
 body{font:15px/1.75 system-ui,"Segoe UI","Microsoft YaHei",sans-serif;max-width:900px;margin:0 auto;padding:24px;color:#222}
 h1{font-size:19px;margin:0 0 6px} .sub{color:#666;font-size:13px;margin-bottom:18px}
 h2{font-size:16px;margin:26px 0 10px;padding-bottom:6px;border-bottom:1px solid #e5e5e5}
 img{max-width:100%%;height:auto;border:1px solid #eee}
 .tag{display:inline-block;background:#eef2fb;color:#3b5bdb;border-radius:3px;padding:1px 8px;margin-right:6px;font-size:12px}
 .model{background:#f8fafc;border-left:3px solid #7c9fe0;padding:12px 16px}
</style></head><body>
<h1>%(title)s</h1><div class="sub">%(sub)s</div>
<h2>题目</h2>%(prompt)s
<h2>写作范文</h2>%(model)s
</body></html>"""


def build_html(rec):
    m = rec["meta"]
    tag_list = [m.get("task") or "", m.get("category") or ""] + list(m.get("topics") or [])
    tags = "".join('<span class="tag">%s</span>' % html_lib.escape(t) for t in tag_list if t)
    sub = "%s · %s · %s" % (tags, html_lib.escape(m.get("code") or ""),
                            html_lib.escape(m.get("questionPage") or ""))
    prompt = "\n".join(b["html"] for b in rec["prompt"]["blocks"]) or "<p>（无）</p>"
    models = []
    for a in rec.get("modelAnswer") or []:
        band = ("Band %s" % a["band"]) if a.get("band") else "范文"
        models.append('<div class="model"><p><b>%s</b></p>%s</div>' % (band, a["html"]))
    return _TPL % {
        "title": html_lib.escape("%s %s %s" % (m.get("task"), m.get("category"), m.get("code"))),
        "sub": sub,
        "prompt": prompt,
        "model": "\n".join(models) or "<p>（无）</p>",
    }


# ---------------------------------------------------------------- 主流程
def safe(name):
    return re.sub(r'[\\/:*?"<>|]+', "_", str(name or "")).strip() or "untitled"


def task1_items(cli):
    out = []
    for key, name in CATS_T1:
        r = cli.call("/api/list/ielts/4/sppt?value=1301_0_%s" % key)
        cli.pause()
        d = (r or {}).get("data") or []
        secs = (d[0].get("sectionList") if d else []) or []
        print("  %-6s %d 题" % (name, len(secs)))
        for s in secs:
            out.append({"task": "Task 1", "category": name, "catKey": key,
                        "topics": [], "item": s})
    return out


def task2_items(cli, with_topics=True):
    by_type = []
    for key, name in CATS_T2:
        r = cli.call("/api/list/ielts/4/sppt?value=1302_0_%s" % key)
        cli.pause()
        d = (r or {}).get("data") or []
        secs = (d[0].get("sectionList") if d else []) or []
        print("  %-6s %d 题" % (name, len(secs)))
        for s in secs:
            by_type.append({"task": "Task 2", "category": name, "catKey": key,
                            "topics": [], "item": s})

    if with_topics:
        # 二维筛选：1302_{话题}_{题型}，用来给每道题打话题标签
        topic_of = {}
        for tkey, tname in TOPICS_T2:
            for key, name in CATS_T2:
                r = cli.call("/api/list/ielts/4/sppt?value=1302_%s_%s" % (tkey, key))
                cli.pause()
                d = (r or {}).get("data") or []
                for s in (d[0].get("sectionList") if d else []) or []:
                    topic_of.setdefault(s["questionId"], set()).add(tname)
        for row in by_type:
            row["topics"] = sorted(topic_of.get(row["item"]["questionId"], []))
    return by_type


def fetch_question(cli, qid):
    r = cli.call("/api/questionPreviewQuestion/%s" % qid)
    cli.pause()
    if not isinstance(r, dict) or not r.get("data"):
        return None, r
    return r["data"], r


def main():
    ap = argparse.ArgumentParser(description="导出剑雅写作分类真题")
    ap.add_argument("--cookie", default="")
    ap.add_argument("--cookie-file")
    ap.add_argument("--out")
    ap.add_argument("--archive-out")
    ap.add_argument("--task", default="", help="1 / 2 / 留空=全部")
    ap.add_argument("--html", action="store_true", help="同时生成可读版 HTML")
    ap.add_argument("--refresh", action="store_true", help="覆盖已有文件")
    ap.add_argument("--no-topics", action="store_true", help="不探测 Task2 话题标签（少 24 次请求）")
    ap.add_argument("--probe", action="store_true", help="只检查 Cookie")
    ap.add_argument("--reindex", action="store_true", help="不联网，只重建索引和清单")
    args = ap.parse_args()
    explicit_out = args.out is not None
    args.out = os.path.abspath(args.out or DEFAULT_OUT)
    archive_root = Path(args.archive_out or (args.out if explicit_out else DEFAULT_ARCHIVE)).resolve()
    # 2027-01-11：每轮抓取的新原始响应单独留档，刷新题库不覆盖历史原始响应。
    raw_root = archive_root / "raw" / str(time.time_ns())

    if args.reindex:
        rows = rebuild_index(args.out, archive_root)
        print("已重建：%d 条 -> %s" % (len(rows), args.out))
        return

    cookie = args.cookie
    selected_cookie = cookie_file(args.cookie_file, "writing", os.path.join(HERE, "cookie.txt"))
    if not cookie and selected_cookie.is_file():
        with open(selected_cookie, "r", encoding="utf-8") as f:
            cookie = f.read()
        if any("\u4e00" <= ch <= "\u9fff" for ch in cookie):
            print("[!] cookie.txt 还是说明文字，请换成真正的 Cookie / Copy as cURL 内容")
            cookie = ""

    cli = Client(cookie=cookie)
    if not cli.cookie:
        raise SystemExit("[!] 需要 Cookie：请设置 .local/secrets/scrapers/writing.txt 或传 --cookie-file")

    info = cli.call("/api/user/info")
    if is_login_error(info):
        raise SystemExit("[!] Cookie 无效或已过期")
    print("[+] 登录态有效")

    if args.probe:
        return

    want = str(args.task)
    print("\n== 拉取题目列表 ==")
    items = []
    if want in ("", "1", "all"):
        print(" Task 1:")
        items += task1_items(cli)
    if want in ("", "2", "all"):
        print(" Task 2:")
        items += task2_items(cli, with_topics=not args.no_topics)

    # 去重（同一题可能出现在多个分类下）
    uniq, order = {}, []
    for row in items:
        qid = row["item"]["questionId"]
        if qid not in uniq:
            uniq[qid] = row
            uniq[qid]["also"] = []
            order.append(qid)
        else:
            uniq[qid]["also"].append("%s/%s" % (row["task"], row["category"]))
    print("\n唯一题目：%d 道" % len(order))

    index = []
    done = 0
    for qid in order:
        row = uniq[qid]
        s = row["item"]
        code = s.get("subTitle") or qid
        title = s.get("title") or ""
        # 2027-01-11：与现行题库目录使用同一个 Task 2 类名。
        category = "同意与否题" if row["category"] == "是否同意" else row["category"]
        folder = os.path.join(args.out, row["task"], safe(category))
        stem = safe("%s_%s" % (code, title))
        dest = os.path.join(folder, stem + ".json")
        if not args.refresh and os.path.exists(dest) and os.path.getsize(dest) > 1024:
            if args.html:
                with open(dest, "r", encoding="utf-8") as existing:
                    export_html(build_html(json.load(existing)), dest, args.out, archive_root)
            print("  - 跳过 %s/%s" % (row["category"], code))
            done += 1
            continue

        data, raw = fetch_question(cli, qid)
        if not data:
            print("  ! %s 拉取失败" % code)
            continue

        blocks = parse_blocks(data.get("contentList"))
        images = []
        os.makedirs(folder, exist_ok=True)
        for b in blocks:
            if "<img" in (b["html"] or "").lower():
                b["html"], imgs = localize_images(b["html"], folder, stem)
                images.extend(imgs)

        models = parse_model_answer(data.get("docList"))
        for a in models:
            if "<img" in (a["html"] or "").lower():
                a["html"], imgs = localize_images(a["html"], folder, stem)
                images.extend(imgs)

        rec = {
            "meta": {
                "task": row["task"],
                "category": row["category"],
                "topics": row.get("topics") or [],
                "alsoIn": row.get("also") or [],
                "code": code,
                "book": title,
                "questionId": qid,
                "qType": data.get("qType"),
                "level1": data.get("level1Name"),
                "level2": data.get("level2Name"),
                "qTopic": data.get("qTopic"),
                "source": "%s/practice/write/%s" % (BASE, "task1" if row["task"] == "Task 1" else "task2"),
                "questionPage": "%s/practice/detail/write/%s" % (BASE, qid),
                "exportedAt": time.strftime("%Y-%m-%d %H:%M:%S"),
            },
            "prompt": {
                "blocks": blocks,
                "text": "\n\n".join(b["text"] for b in blocks if b["text"]),
                "images": images,
            },
            "modelAnswer": models,
            "modelAnswerAvailable": bool(models),
            "note": None if models else "源站未提供范文（剑雅17/18 的 docList code=9 为空）",
            "raw": {"code": raw.get("code"), "data": data},
        }

        if archive_root != Path(args.out):
            raw_dest = raw_root / Path(dest).relative_to(args.out)
            raw_dest.parent.mkdir(parents=True, exist_ok=True)
            with raw_dest.open("x", encoding="utf-8") as raw_file:
                json.dump(rec.pop("raw"), raw_file, ensure_ascii=False, indent=1)
        with open(dest, "w", encoding="utf-8") as f:
            json.dump(rec, f, ensure_ascii=False, indent=1)
        if args.html:
            export_html(build_html(rec), dest, args.out, archive_root)

        index.append({
            "task": row["task"], "category": row["category"], "topics": row.get("topics") or [],
            "code": code, "book": title, "questionId": qid,
            "modelBand": [a.get("band") for a in models],
            "file": os.path.relpath(dest, args.out).replace("\\", "/"),
        })
        done += 1
        print("  + %s/%s  %s  (范文 %d 篇)" % (
            row["task"], row["category"], code,
            len(models)))

    # 索引 + 清单
    rows = rebuild_index(args.out, archive_root)
    done_rows = len(rows)

    print("\n完成：写入/跳过 %d 道，索引 %d 条 -> %s" % (done, done_rows, args.out))
    if cli.failures:
        print("失败 %d 条：" % len(cli.failures))
        # 避免把认证请求或远端错误正文写进日志。


def rebuild_index(out_dir, archive_dir=None):
    """扫描输出目录重建 _index.json 与 导出清单.csv。"""
    rows = []
    for root, _d, fs in os.walk(out_dir):
        for fn in fs:
            if not fn.endswith(".json") or fn == "_index.json":
                continue
            p = os.path.join(root, fn)
            try:
                with open(p, "r", encoding="utf-8") as f:
                    rec = json.load(f)
                m = rec.get("meta") or {}
                rows.append({
                    "task": m.get("task"), "category": m.get("category"),
                    "topics": m.get("topics") or [], "code": m.get("code"),
                    "book": m.get("book"), "questionId": m.get("questionId"),
                    "modelBand": [a.get("band") for a in (rec.get("modelAnswer") or [])
                                  if a.get("band")],
                    "file": os.path.relpath(p, out_dir).replace("\\", "/"),
                })
            except Exception:
                continue

    def key(r):
        t = 1 if r.get("task") == "Task 1" else 2
        cats = [n for _k, n in (CATS_T1 if t == 1 else CATS_T2)]
        try:
            ci = cats.index(r.get("category"))
        except ValueError:
            ci = 99
        return (t, ci, str(r.get("code")))
    rows.sort(key=key)
    archive_dir = archive_dir or out_dir
    os.makedirs(archive_dir, exist_ok=True)
    with open(os.path.join(archive_dir, "_index.json"), "w", encoding="utf-8") as f:
        json.dump(rows, f, ensure_ascii=False, indent=1)

    import csv
    with open(os.path.join(archive_dir, "导出清单.csv"), "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["Task", "分类", "话题", "题号", "来源", "questionId", "范文Band", "文件"])
        for r in rows:
            w.writerow([r["task"], r["category"], "/".join(r["topics"] or []), r["code"],
                        r["book"], r["questionId"], "/".join(r["modelBand"]),
                        r["file"]])
    return rows


if __name__ == "__main__":
    sys.exit(main())
