# -*- coding: utf-8 -*-
"""
导出新东方雅思（ieltscat.xdf.cn）听力练习：每个 Section 一个 JSON。

每个 JSON 由两部分组成：
  1. listening  —— 精听页（/intensive/intensive/{listenId}/2/1）的听力原文（逐句中英）、音频地址
  2. questions  —— 开始做题后的题目原文（需登录 Cookie）

用法：
    py fetch_ieltscat_listen.py --probe                 # 只检查 Cookie 是否有效
    py fetch_ieltscat_listen.py --books 20              # 只导 剑雅20
    py fetch_ieltscat_listen.py --books 19-20 --no-audio
    py fetch_ieltscat_listen.py                         # 导全部（剑雅5-20）

Cookie 放在脚本同目录的 cookie.txt（整行粘贴浏览器的 Cookie 请求头）。
"""
import argparse
import hashlib
import html as html_lib
import http.client
import json
import os
import random
import re
import ssl
import sys
from pathlib import Path
import time
import urllib.error
import urllib.parse
import urllib.request

BASE = "https://ieltscat.xdf.cn"
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36")
HERE = os.path.dirname(os.path.abspath(__file__))
# 脚本在 scripts/scrapers/listening/，运行题库默认写回 library/banks/listening/剑雅听力导出。
DEFAULT_OUT = os.path.abspath(os.path.join(HERE, "..", "..", "..", "library", "banks", "listening", "剑雅听力导出"))

# 2027-01-11：默认分流题库、录音及离线预览，显式 --out 可继续单目录导出。
sys.path.insert(0, os.path.dirname(HERE))
from scraper_paths import PROJECT, cookie_file, export_html

DEFAULT_AUDIO = PROJECT / "library" / "media" / "listening" / "剑雅听力导出"
DEFAULT_ARCHIVE = PROJECT / "library" / "archive" / "剑雅真题" / "listening" / "scraper-exports"


# ---------------------------------------------------------------- HTTP 层
def normalize_cookie(raw):
    """接受多种粘贴形式，统一成 Cookie 值：
       - "a=b; c=d"
       - "Cookie: a=b; c=d"
       - 整段 "Copy as cURL"，其中 -H 'Cookie: a=b; c=d'
    """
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
    """直连 + 复用同一条 HTTPS 连接。

    注意：不要用 urllib 的默认行为，它会读取系统代理（Clash/V2Ray 之类）。
    国内站点走代理每次请求要多等好几秒，直连只要几十毫秒。
    """

    def __init__(self, cookie="", delay=(0.25, 0.6), retries=3, timeout=40):
        self.cookie = normalize_cookie(cookie)
        self.delay = delay
        self.retries = retries
        self.timeout = timeout
        self.failures = []
        self._conn = None

    def _headers(self, referer):
        h = {
            "User-Agent": UA,
            "FromURL": "ieltscat.xdf.cn",
            "Origin": BASE,
            "Referer": referer,
            "Accept": "application/json, text/plain, */*",
            "X-Requested-With": "XMLHttpRequest",
            "Accept-Language": "zh-CN,zh;q=0.9",
            "Connection": "keep-alive",
        }
        if self.cookie:
            h["Cookie"] = self.cookie
        return h

    def _connection(self):
        if self._conn is None:
            self._conn = http.client.HTTPSConnection(
                "ieltscat.xdf.cn", 443, timeout=self.timeout,
                context=ssl.create_default_context())
        return self._conn

    def close(self):
        if self._conn is not None:
            try:
                self._conn.close()
            except Exception:
                pass
            self._conn = None

    def call(self, path, data=None, referer="/practice/listen/order", raw=False):
        """GET（data=None）或表单 POST。返回解析后的 JSON / bytes。"""
        sep = "&" if "?" in path else "?"
        path = path + sep + "_t=%d" % int(time.time() * 1000)
        body = None
        method = "GET"
        h = self._headers(BASE + referer)
        if data is not None:
            body = urllib.parse.urlencode(data).encode("utf-8")
            method = "POST"
            h["Content-Type"] = "application/x-www-form-urlencoded; charset=UTF-8"

        last = None
        for attempt in range(self.retries):
            try:
                conn = self._connection()
                conn.request(method, path, body=body, headers=h)
                resp = conn.getresponse()
                payload = resp.read()
                if resp.status >= 400:
                    raise IOError("HTTP %s" % resp.status)
                if raw:
                    return payload
                try:
                    return json.loads(payload.decode("utf-8"))
                except ValueError:
                    return {"_raw": payload.decode("utf-8", "replace")}
            except Exception as e:                       # 连接断了就重连
                last = "%s: %s" % (type(e).__name__, e)
                self.close()
            time.sleep(1.0 * (attempt + 1) + random.random())
        self.failures.append((path, last))
        return {"_error": last}

    def pause(self):
        time.sleep(random.uniform(*self.delay))


def is_login_error(resp):
    if not isinstance(resp, dict):
        return False
    return resp.get("status") == 42 or resp.get("code") == 42 or "非法请求" in str(resp.get("message"))


# ---------------------------------------------------------------- 列表
def fetch_books(cli):
    r = cli.call("/api/list/ielts/1/order?value=0")
    if not isinstance(r, dict) or not r.get("data"):
        raise SystemExit("获取书目失败：%s" % json.dumps(r, ensure_ascii=False)[:300])
    books = r["data"].get("jianyaList") or []
    cli.pause()
    return books


def fetch_tests(cli, book_id):
    r = cli.call("/api/list/ielts/1/order?value=%s" % book_id)
    cli.pause()
    if not isinstance(r, dict) or not isinstance(r.get("data"), list):
        return []
    return r["data"]


# ---------------------------------------------------------------- 精听
def fetch_intensive(cli, listen_id):
    referer = "/intensive/intensive/%s/2/1" % listen_id
    r = cli.call("/api/newquestion/getIntensive", {"qId": listen_id}, referer=referer)
    cli.pause()
    d = (r or {}).get("data") or {}
    sentences = sorted(d.get("sentence") or [], key=lambda s: int(s.get("sortNum") or 0))
    return {
        "qName": d.get("qName"),
        "memo": d.get("memo"),
        "audioUrl": d.get("audioUrl"),
        "sentenceCount": len(sentences),
        "sentences": [
            {
                "sortNum": int(s.get("sortNum") or 0),
                "start": s.get("start"),
                "end": s.get("end"),
                "en": (s.get("entext") or "").strip(),
                "zh": (s.get("cntext") or "").strip(),
            }
            for s in sentences
        ],
        "transcript": "\n".join((s.get("entext") or "").strip() for s in sentences).strip(),
    }


# ---------------------------------------------------------------- 做题
def _clean_text(s):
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
    return s.strip()


def extract_texts(node, out, depth=0):
    """从题目 JSON 里尽力抽出可读文本：展开内嵌 JSON、解码实体、去标签。"""
    if depth > 16 or node is None or isinstance(node, bool):
        return
    if isinstance(node, (int, float)):
        return
    if isinstance(node, str):
        t = node.strip()
        if t[:1] in "{[" and t[-1:] in "}]":          # 内嵌的 JSON 字符串
            try:
                extract_texts(json.loads(t), out, depth + 1)
                return
            except Exception:
                pass
        t = _clean_text(t)
        if t and not re.match(r"^[\d\s\.\-/]+$", t):   # 跳过纯数字
            if not out or out[-1] != t:
                out.append(t)
        return
    if isinstance(node, list):
        for item in node:
            extract_texts(item, out, depth + 1)
        return
    if isinstance(node, dict):
        for k, v in node.items():
            if k in ("audio", "audioUrl", "imgUrl", "imageUrl", "picUrl", "video", "url",
                     "userInfo", "bPA", "questionDate"):
                continue
            extract_texts(v, out, depth + 1)


def _parse_block(content_list):
    """contentList -> 结构化块。

    每块保留：原始 HTML（表格/空位）、选项列表、以及块内自带的答案。
    sctype: 101 富文本 / 201 文本选择题 / 208 拖拽填空 / 216 文本填空(表格)
    """
    blocks = []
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
            try:
                html = json.dumps(html, ensure_ascii=False)
            except Exception:
                html = str(html)

        # 选项（选择题 A-E / 拖拽题词库 A-H）
        # 注意：202 多媒体选择题的选项本身可能就是 <img>，所以原始 HTML 必须留着
        options = []
        for o in obj.get("options") or []:
            if isinstance(o, dict):
                opt_html = o.get("option") or ""
                if not isinstance(opt_html, str):
                    try:
                        opt_html = json.dumps(opt_html, ensure_ascii=False)
                    except Exception:
                        opt_html = str(opt_html)
                options.append({
                    "name": o.get("name"),
                    "html": opt_html,
                    "text": _clean_text(opt_html),
                })

        # 块内自带的答案：201 是 value("BD")，208 是 content[{sccode,value,order}]
        blanks = []
        cobj = obj.get("content")
        if isinstance(cobj, list):
            for it in cobj:
                if isinstance(it, dict) and it.get("sccode"):
                    blanks.append({
                        "sccode": it.get("sccode"),
                        "value": it.get("value"),
                        "order": it.get("order"),
                    })

        text = _clean_text(html)
        if options:
            text += "\n" + "\n".join("%s. %s" % (o["name"], o["text"]) for o in options)

        blocks.append({
            "pageId": c.get("pageId"),
            "type": c.get("type"),
            "sctype": obj.get("sctype") or c.get("type"),
            "kind": obj.get("name"),
            "html": html,
            "options": options,
            "value": obj.get("value") if not blanks else None,
            "blanks": blanks,
            "text": text.strip(),
        })
    return blocks


def _parse_analysis(content_list):
    """contentAnalyze -> 逐题解析（HTML + 纯文本）。"""
    out = []
    for c in content_list or []:
        raw = c.get("contentAnalyze")
        if not raw:
            continue
        obj = {}
        if isinstance(raw, str):
            try:
                obj = json.loads(raw)
            except Exception:
                obj = {"body": raw}
        elif isinstance(raw, dict):
            obj = raw
        html = obj.get("body") or ""
        if not isinstance(html, str):
            try:
                html = json.dumps(html, ensure_ascii=False)
            except Exception:
                html = str(html)
        if html.strip():
            out.append({
                "pageId": c.get("pageId"),
                "html": html,
                "text": _clean_text(html),
            })
    return out


def _parse_answers(data):
    """bPA.scoreList -> 标准答案。多解用 | 分隔；选择题是字母组合。"""
    out = []
    for s in ((data.get("bPA") or {}).get("scoreList") or []):
        right = (s.get("rightAnswer") or "").strip()
        out.append({
            "questionIndex": s.get("questionIndex") or s.get("orderId"),
            "scoreCode": s.get("scoreCode"),
            "rightAnswer": right,
            "accepted": [x.strip() for x in right.split("|") if x.strip()],
            "answerContent": s.get("answerContent"),
        })
    out.sort(key=lambda a: (int(a["questionIndex"]) if str(a.get("questionIndex") or "").isdigit() else 999))
    return out


def _doc_transcript_audio(data):
    """docList 里取听力原文(HTML) 与音频地址。"""
    transcript, audio = None, None
    for doc in data.get("docList") or []:
        body = ((doc.get("list") or [{}])[0] or {}).get("body")
        if isinstance(body, dict) and body.get("audio") and not audio:
            audio = body["audio"]
        elif isinstance(body, str) and body.strip() and not transcript and doc.get("code") == "7":
            transcript = body
    if not transcript:
        for doc in data.get("docList") or []:
            body = ((doc.get("list") or [{}])[0] or {}).get("body")
            if isinstance(body, str) and body.strip().startswith("<p>") and not audio:
                transcript = body
                break
    return transcript, audio


def fetch_questions(cli, question_id):
    """题目原文 + 答案 + 解析。

    优先用「预览」接口 /api/questionPreviewQuestion/{questionId}：
    它一次返回题目块、听力原文、音频、标准答案(bPA.scoreList) 和逐题解析(contentAnalyze)，
    而且不会在你账号下创建练习记录。失败时才退回「建练习 + 取详情」。
    """
    pv = cli.call("/api/questionPreviewQuestion/%s" % question_id)
    cli.pause()
    if isinstance(pv, dict) and pv.get("data"):
        data = pv["data"]
        transcript, audio = _doc_transcript_audio(data)
        texts = []
        extract_texts(data.get("contentList"), texts)
        return {
            "ok": True,
            "source": "preview",
            "raw": {"code": pv.get("code"), "data": data},
            "blocks": _parse_block(data.get("contentList")),
            "answers": _parse_answers(data),
            "analysis": _parse_analysis(data.get("contentList")),
            "transcriptHtml": transcript,
            "audioUrl": audio,
            "questionText": "\n".join(texts),
            "intensiveListenId": data.get("intensiveListenId"),
        }
    if pv and is_login_error(pv):
        return {"ok": False, "reason": "cookie_invalid", "detail": pv}

    # ---- 回退：建练习再取详情（会留下一条练习记录）----
    created = cli.call("/api/exam/create/1/%s" % question_id)
    cli.pause()
    exam_id = None
    if isinstance(created, dict):
        d = created.get("data")
        if isinstance(d, dict):
            exam_id = d.get("examId") or d.get("id")
        elif isinstance(d, (str, int)):
            exam_id = d
    if not exam_id:
        return {"ok": False, "reason": "preview_and_create_failed", "detail": {"preview": pv, "create": created}}

    detail = cli.call("/api/question/%s/%s" % (exam_id, question_id))
    cli.pause()
    if not isinstance(detail, dict) or not (detail.get("data")):
        return {"ok": False, "reason": "question_failed", "examId": exam_id, "detail": detail}

    data = detail.get("data") or {}
    transcript, audio = _doc_transcript_audio(data)
    texts = []
    extract_texts(data.get("contentList"), texts)
    extract_texts(data.get("docList"), texts)
    return {
        "ok": True,
        "source": "practice",
        "examId": exam_id,
        "raw": {"code": detail.get("code"), "data": data},
        "blocks": _parse_block(data.get("contentList")),
        "answers": _parse_answers(data),
        "analysis": _parse_analysis(data.get("contentList")),
        "transcriptHtml": transcript,
        "audioUrl": audio,
        "questionText": "\n".join(texts),
        "intensiveListenId": data.get("intensiveListenId"),
    }


# ---------------------------------------------------------------- 图片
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
    if u.startswith("http://") or u.startswith("https://"):
        return u
    return None


def _img_filename(url):
    h = hashlib.md5(url.encode("utf-8")).hexdigest()[:10]
    ext = os.path.splitext(urllib.parse.urlparse(url).path)[1].lower()
    if ext not in _IMG_EXT:
        ext = ".png"
    return "img_%s%s" % (h, ext)


def localize_images(cli, record, test_dir, stem):
    """把 HTML 里的 <img src> 下载到 <stem>_files/，并把 src 改成相对路径。

    原始 URL 记在 questions.images 里，方便日后核对/重下。
    返回 (record, 新增图片数)。
    """
    holders = []
    for b in record.get("questions", {}).get("blocks") or []:
        if isinstance(b.get("html"), str) and "<img" in b["html"].lower():
            holders.append(b)
        # 选项里也可能是图（202 多媒体选择题）
        for o in b.get("options") or []:
            if isinstance(o.get("html"), str) and "<img" in o["html"].lower():
                holders.append(o)
    for a in record.get("analysis") or []:
        if isinstance(a.get("html"), str) and "<img" in a["html"].lower():
            holders.append(a)
    if isinstance((record.get("listening") or {}).get("transcriptHtml"), str) \
            and "<img" in record["listening"]["transcriptHtml"].lower():
        holders.append(record["listening"])

    if not holders:
        return record, 0

    files_dir = os.path.join(test_dir, "%s_files" % stem)
    mapping = {}
    added = 0
    for h in holders:
        for m in _IMG_TAG.finditer(h["html"]):
            orig = m.group(3)
            absu = _abs_url(orig)
            if not absu:
                continue
            if absu not in mapping:
                dest = os.path.join(files_dir, _img_filename(absu))
                got = download(cli, absu, dest)
                mapping[absu] = (os.path.relpath(dest, test_dir).replace("\\", "/")
                                 if got else orig)
                if got:
                    added += 1
            local = mapping[absu]
            h["html"] = h["html"].replace(orig, local)

    imgs = record.setdefault("questions", {}).setdefault("images", [])
    known = set(i["url"] for i in imgs)
    for absu, local in mapping.items():
        if absu in known:
            continue
        imgs.append({"url": absu, "file": local if not local.startswith("http") else None})
    return record, added


# ---------------------------------------------------------------- 可读版 HTML
_HTML_TPL = """<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<title>%(title)s</title>
<style>
 body{font:15px/1.7 system-ui,"Segoe UI","Microsoft YaHei",sans-serif;max-width:1000px;margin:0 auto;padding:24px;color:#222;background:#fff}
 h1{font-size:20px;margin:0 0 4px} .sub{color:#666;font-size:13px;margin-bottom:16px}
 h2{font-size:16px;margin:28px 0 10px;padding-bottom:6px;border-bottom:1px solid #e5e5e5}
 table{border-collapse:collapse;width:100%%;margin:8px 0}
 td,th{border:1px solid #c8c8c8;padding:6px 8px;vertical-align:top}
 th{background:#eef2f8}
 input.input-item,span[role=replace]{display:inline-block;min-width:90px;border-bottom:1px solid #888;color:#2b6cb0}
 .audio{margin:10px 0} .ans td{padding:4px 8px} .ans .n{width:60px;text-align:center;color:#2b6cb0;font-weight:600}
 .ana{background:#f6f8fc;border-left:3px solid #7c9fe0;padding:10px 14px;margin:10px 0}
 .multi{color:#888;font-size:12px}
 .multi .opt{margin:6px 0;color:#222;font-size:14px}
 .multi .opt img{max-width:320px;height:auto;vertical-align:middle}
</style></head><body>
<h1>%(title)s</h1>
<div class="sub">%(sub)s</div>
%(audio)s
<h2>听力原文</h2>
%(transcript)s
<h2>题目</h2>
%(blocks)s
<h2>答案</h2>
%(answers)s
<h2>解析</h2>
%(analysis)s
</body></html>
"""


def build_html(record):
    m = record.get("meta") or {}
    li = record.get("listening") or {}
    qs = record.get("questions") or {}

    title = "%s %s %s" % (m.get("book") or "", m.get("test") or "", m.get("section") or "")
    sub = " · ".join(x for x in [m.get("subTitle") or "", "listenId %s" % m.get("listenId"),
                                 "questionId %s" % m.get("questionId"),
                                 m.get("questionPage") or ""] if x)

    audio = ""
    if li.get("audioFile"):
        audio = '<div class="audio"><audio controls preload="none" src="%s"></audio></div>' % li["audioFile"]

    transcript = li.get("transcriptHtml")
    if not transcript:
        transcript = "<pre>%s</pre>" % html_lib.escape(li.get("transcript") or "")

    blocks = []
    for b in qs.get("blocks") or []:
        inner = b.get("html") or ""
        if b.get("options") and b.get("sctype") in ("201", "202", "208"):
            parts = []
            for o in b["options"]:
                body = o.get("html") if isinstance(o.get("html"), str) else ""
                if "<img" not in body.lower():
                    body = html_lib.escape(o.get("text") or "")
                parts.append('<div class="opt"><b>%s.</b> %s</div>'
                             % (html_lib.escape(str(o.get("name"))), body))
            inner += '<div class="multi">%s</div>' % "".join(parts)
        blocks.append('<section data-sctype="%s">%s</section>' % (b.get("sctype"), inner))
    blocks_html = "\n".join(blocks) or "<p>（无）</p>"

    rows = []
    for a in record.get("answers") or []:
        rows.append("<tr><td class=\"n\">%s</td><td>%s</td><td class=\"multi\">%s</td></tr>" % (
            a.get("questionIndex"), html_lib.escape(a.get("rightAnswer") or ""),
            html_lib.escape(" | ".join(a.get("accepted") or []))))
    answers = ('<table class="ans"><tr><th>题号</th><th>标准答案</th><th>可接受写法</th></tr>%s</table>'
               % "".join(rows)) if rows else "<p>（无）</p>"

    ana = "".join('<div class="ana">%s</div>' % (a.get("html") or "") for a in record.get("analysis") or [])

    return _HTML_TPL % {
        "title": html_lib.escape(title),
        "sub": html_lib.escape(sub),
        "audio": audio,
        "transcript": transcript,
        "blocks": blocks_html,
        "answers": answers,
        "analysis": ana or "<p>（无）</p>",
    }


# ---------------------------------------------------------------- 下载
_DIRECT = urllib.request.build_opener(urllib.request.ProxyHandler({}))   # 直连，绕开系统代理


def download(cli, url, dest):
    if not url:
        return None
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    if os.path.exists(dest) and os.path.getsize(dest) > 1024:
        return dest
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Referer": BASE + "/"})
    tmp = dest + ".part"
    try:
        with _DIRECT.open(req, timeout=180) as resp, open(tmp, "wb") as f:
            while True:
                chunk = resp.read(1 << 16)
                if not chunk:
                    break
                f.write(chunk)
        os.replace(tmp, dest)
        return dest
    except Exception as e:
        if os.path.exists(tmp):
            os.remove(tmp)
        cli.failures.append((url, "download: %s" % e))
        return None


# ---------------------------------------------------------------- 主流程
def safe(name):
    return re.sub(r'[\\/:*?"<>|]+', "_", str(name)).strip() or "untitled"


def book_number(name):
    m = re.search(r"(\d+)", name or "")
    return int(m.group(1)) if m else -1


# 2027-01-11：汇总清单作为抓取留档，保留显式单目录导出。
def rebuild_index(out_dir, archive_dir=None):
    """扫描输出目录重建 _index.json（续跑后也保持一致）。"""
    rows = []
    for root, _dirs, files in os.walk(out_dir):
        for fn in files:
            if not fn.lower().endswith(".json") or fn == "_index.json":
                continue
            p = os.path.join(root, fn)
            try:
                with open(p, "r", encoding="utf-8") as f:
                    rec = json.load(f)
                m = rec.get("meta") or {}
                li = rec.get("listening") or {}
                qs = rec.get("questions") or {}
                rows.append({
                    "book": m.get("book"),
                    "test": m.get("test"),
                    "section": m.get("section"),
                    "subTitle": m.get("subTitle"),
                    "listenId": m.get("listenId"),
                    "questionId": m.get("questionId"),
                    "sentences": li.get("sentenceCount"),
                    "audioFile": li.get("audioFile"),
                    "questionsOk": qs.get("ok"),
                    "file": os.path.relpath(p, out_dir).replace("\\", "/"),
                })
            except Exception:
                continue

    def key(r):
        return (book_number(r.get("book")), str(r.get("test")), str(r.get("section")))

    rows.sort(key=key)
    index_dir = archive_dir or out_dir
    os.makedirs(index_dir, exist_ok=True)
    with open(os.path.join(index_dir, "_index.json"), "w", encoding="utf-8") as f:
        json.dump(rows, f, ensure_ascii=False, indent=1)
    return rows


def parse_range(s):
    """'20' / '19-20' / '5,7,19-20' -> set of ints；空 -> None"""
    if not s:
        return None
    out = set()
    for part in s.replace("，", ",").split(","):
        part = part.strip()
        if not part:
            continue
        if "-" in part:
            a, b = part.split("-", 1)
            out.update(range(int(a), int(b) + 1))
        else:
            out.add(int(part))
    return out


# 2027-01-11：续跑使用可播放的同名文件，在新旧音频目录中依次查找。
def existing_audio(directory, stem):
    for extension in (".mp3", ".m4a", ".wav", ".ogg", ".aac", ".flac", ".mp4"):
        file = directory / (stem + extension)
        if file.is_file() and file.stat().st_size > 0:
            return file
    return None


def main():
    ap = argparse.ArgumentParser(description="导出剑雅听力精听原文 + 题目原文")
    ap.add_argument("--cookie", default="", help="浏览器 Cookie 字符串；留空则读 cookie.txt")
    # 2027-01-11：凭据从本机 secrets 读取，目录参数继续接受旧的单目录布局。
    ap.add_argument("--cookie-file")
    ap.add_argument("--out")
    ap.add_argument("--audio-out")
    ap.add_argument("--archive-out")
    ap.add_argument("--books", default="", help="书号过滤，如 20 / 19-20 / 5,8")
    ap.add_argument("--tests", default="", help="Test 号过滤，如 1 / 1,2")
    ap.add_argument("--sections", default="", help="Section 号过滤，如 1 / 1,4")
    ap.add_argument("--no-audio", action="store_true", help="不下载音频")
    ap.add_argument("--no-images", action="store_true", help="不下载题目里的图片（地图/平面图/图表）")
    ap.add_argument("--images-only", action="store_true",
                    help="不调接口，只给已有 JSON 补下图片并把 img src 改为本地路径")
    ap.add_argument("--html", action="store_true", help="同时生成可读版 HTML（表格/地图直接看）")
    ap.add_argument("--html-only", action="store_true", help="只根据已有 JSON 重新生成 HTML")
    ap.add_argument("--no-questions", action="store_true", help="只导精听原文")
    ap.add_argument("--resume", action="store_true", help="跳过已存在的 JSON")
    ap.add_argument("--refresh", action="store_true", help="重抓并覆盖已有 JSON（音频已存在则不重下）")
    ap.add_argument("--probe", action="store_true", help="只检查 Cookie")
    args = ap.parse_args()
    explicit_out = args.out is not None
    args.out = os.path.abspath(args.out or DEFAULT_OUT)
    audio_root = Path(args.audio_out or (args.out if explicit_out else DEFAULT_AUDIO)).resolve()
    archive_root = Path(args.archive_out or (args.out if explicit_out else DEFAULT_ARCHIVE)).resolve()

    cookie = args.cookie
    selected_cookie = cookie_file(args.cookie_file, "listening", os.path.join(HERE, "cookie.txt"))
    if not cookie and selected_cookie.is_file():
        with open(selected_cookie, "r", encoding="utf-8") as f:
            cookie = f.read()
        if any("\u4e00" <= ch <= "\u9fff" for ch in cookie):
            print("[!] cookie.txt 里还是中文说明文字，请替换成真正的 Cookie（或 Copy as cURL 的内容）。")
            cookie = ""
    cli = Client(cookie=cookie)
    cookie = cli.cookie

    if cookie and not args.no_questions:
        info = cli.call("/api/user/info")
        if is_login_error(info) or (isinstance(info, dict) and info.get("_error")):
            print("[!] Cookie 无效或已过期，做题部分会跳过。请重新复制 Cookie。")
            cookie = cli.cookie = ""
        else:
            print("[+] 登录态有效")
    elif not cookie:
        print("[!] 未提供 Cookie：只导精听原文，做题部分为空。")

    if args.probe:
        print("已配置有效登录态" if cookie else "登录态不可用")
        return

    if args.html_only:
        n = 0
        for root, _dirs, fnames in os.walk(args.out):
            for fn in fnames:
                if not fn.lower().endswith(".json") or fn == "_index.json":
                    continue
                p = os.path.join(root, fn)
                with open(p, "r", encoding="utf-8") as f:
                    rec = json.load(f)
                # 2027-01-11：旧 JSON 可能记录剑雅 12 重编号前的文件名，优先匹配同名录音。
                track_dir = audio_root / Path(root).relative_to(args.out)
                audio = existing_audio(track_dir, Path(fn).stem) or existing_audio(Path(root), Path(fn).stem)
                export_html(build_html(rec), p, args.out, archive_root, audio)
                n += 1
        print("生成 HTML：%d 个" % n)
        return

    if args.images_only:
        files = imgs = touched = 0
        for root, _dirs, fnames in os.walk(args.out):
            for fn in fnames:
                if not fn.lower().endswith(".json") or fn == "_index.json":
                    continue
                p = os.path.join(root, fn)
                with open(p, "r", encoding="utf-8") as f:
                    rec = json.load(f)
                rec, added = localize_images(cli, rec, root, os.path.splitext(fn)[0])
                files += 1
                if added:
                    with open(p, "w", encoding="utf-8") as f:
                        json.dump(rec, f, ensure_ascii=False, indent=1)
                    touched += 1
                    imgs += added
                    print("  + %s  图片 %d 张" % (os.path.relpath(p, args.out), added))
        print("\n扫描 %d 个 JSON，%d 个补了图片，共 %d 张" % (files, touched, imgs))
        return

    books = fetch_books(cli)
    want_books = parse_range(args.books)
    want_tests = parse_range(args.tests)
    want_secs = parse_range(args.sections)

    total = ok = 0
    index = []
    for b in books:
        bno = book_number(b.get("jianyaName"))
        if want_books and bno not in want_books:
            continue
        book_dir = os.path.join(args.out, safe(b.get("jianyaName")))
        tests = fetch_tests(cli, b.get("jianyaId"))
        print("\n=== %s (%s) —— %d 个 Test" % (b.get("jianyaName"), b.get("jianyaId"), len(tests)))
        for t in tests:
            tname = t.get("name") or ("Test %s" % t.get("keyCode"))
            if want_tests:
                m = re.search(r"(\d+)", tname)
                if not m or int(m.group(1)) not in want_tests:
                    continue
            test_dir = os.path.join(book_dir, safe(tname))
            track_dir = audio_root / Path(test_dir).relative_to(args.out)
            for s in (t.get("sectionList") or []):
                title = s.get("title") or ""
                m = re.search(r"(\d+)", title)
                if want_secs and (not m or int(m.group(1)) not in want_secs):
                    continue
                total += 1
                name = "%s_%s.json" % (safe(tname), safe(title))
                dest = os.path.join(test_dir, name)
                stem = Path(name).stem
                saved_audio = existing_audio(track_dir, stem) or existing_audio(Path(test_dir), stem)
                if args.resume and not args.refresh and os.path.exists(dest) and os.path.getsize(dest) > 2048 and (args.no_audio or saved_audio):
                    print("  - 跳过 %s/%s" % (tname, title))
                    ok += 1
                    continue

                listen_id = s.get("listenId")
                qid = s.get("questionId")
                print("  -> %s/%s  listenId=%s questionId=%s" % (tname, title, listen_id, qid))

                listening = fetch_intensive(cli, listen_id)

                audio_file = saved_audio.name if saved_audio else None
                if not args.no_audio and not saved_audio:
                    if not listening.get("audioUrl"):
                        pass
                    else:
                        ext = os.path.splitext(urllib.parse.urlparse(listening["audioUrl"]).path)[1] or ".mp3"
                        audio_file = download(cli, listening["audioUrl"],
                                              os.path.join(track_dir, "%s_%s%s" % (
                                                  safe(tname), safe(title), ext)))
                        if audio_file:
                            audio_file = os.path.basename(audio_file)

                questions = {"ok": False, "reason": "skipped"}
                if not args.no_questions and cookie:
                    questions = fetch_questions(cli, qid)
                    if questions.get("ok") and questions.get("audioUrl") and not args.no_audio and not audio_file:
                        ext = os.path.splitext(urllib.parse.urlparse(questions["audioUrl"]).path)[1] or ".mp3"
                        f = download(cli, questions["audioUrl"],
                                     os.path.join(track_dir, "%s_%s%s" % (safe(tname), safe(title), ext)))
                        if f:
                            audio_file = os.path.basename(f)

                record = {
                    "meta": {
                        "book": b.get("jianyaName"),
                        "bookId": b.get("jianyaId"),
                        "test": tname,
                        "testId": t.get("keyCode"),
                        "section": title,
                        "subTitle": s.get("subTitle"),
                        "questionId": qid,
                        "listenId": listen_id,
                        "totalQuestions": s.get("totalNum"),
                        "source": "https://ieltscat.xdf.cn/practice/listen/order",
                        "transcriptPage": "%s/intensive/intensive/%s/2/1" % (BASE, listen_id),
                        "questionPage": "%s/practice/detail/listen/%s" % (BASE, qid),
                        "answerSource": questions.get("source"),
                        "exportedAt": time.strftime("%Y-%m-%d %H:%M:%S"),
                    },
                    "listening": {
                        "title": listening.get("qName"),
                        "memo": listening.get("memo"),
                        "audioUrl": listening.get("audioUrl"),
                        "audioFile": audio_file,
                        "sentenceCount": listening.get("sentenceCount"),
                        "transcript": listening.get("transcript"),
                        "sentences": listening.get("sentences"),
                        "transcriptHtml": questions.get("transcriptHtml"),
                    },
                    "questions": {
                        "ok": questions.get("ok"),
                        "reason": questions.get("reason"),
                        "examId": questions.get("examId"),
                        "audioUrl": questions.get("audioUrl"),
                        "blocks": questions.get("blocks"),
                        "questionText": questions.get("questionText"),
                        "raw": questions.get("raw"),
                    },
                    "answers": questions.get("answers"),
                    "analysis": questions.get("analysis"),
                }
                os.makedirs(test_dir, exist_ok=True)
                if not args.no_images:
                    record, n_img = localize_images(cli, record, test_dir, "%s_%s" % (safe(tname), safe(title)))
                    if n_img:
                        print("     图片 %d 张" % n_img)

                with open(dest, "w", encoding="utf-8") as f:
                    json.dump(record, f, ensure_ascii=False, indent=1)

                if args.html:
                    audio = saved_audio or (track_dir / audio_file if audio_file else None)
                    export_html(build_html(record), dest, args.out, archive_root, audio)

                ok += 1
                print("     保存 %s（%s 句，题目%s，答案%d条，解析%d段）" % (
                    os.path.relpath(dest, args.out), listening.get("sentenceCount"),
                    "OK" if questions.get("ok") else questions.get("reason"),
                    len(questions.get("answers") or []), len(questions.get("analysis") or [])))

    os.makedirs(args.out, exist_ok=True)
    index = rebuild_index(args.out, archive_root)
    print("\n完成：%d/%d 个 Section，输出目录 %s" % (ok, total, args.out))
    print("索引：%d 条 -> %s" % (len(index), archive_root / "_index.json"))
    if cli.failures:
        print("失败 %d 条：" % len(cli.failures))
        # 下载和接口 URL 可能含签名参数，日志仅记录失败计数。
    if not args.no_questions and not cookie:
        print("提示：做题原文需要有效登录态，设置本机凭据后可用 --resume 重跑。")


if __name__ == "__main__":
    sys.exit(main())
