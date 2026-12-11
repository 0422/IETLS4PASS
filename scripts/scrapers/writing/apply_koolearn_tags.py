# -*- coding: utf-8 -*-
"""
用 liuxue.koolearn.com 的标签覆盖写作 JSON 里的标签字段。

- 标签来源：https://liuxue.koolearn.com/ielts/write-0-{bookId}-0/ 每页的题目卡片
- 题号对应：我们的 C20T1W1 <-> koolearn 的 C20-T1-T1
  注意 ieltscat 的剑雅12 把 Test 编成 5-8，需要映射回 koolearn 的 T1-T4
- 只改字段，不动文件位置；同时重建 _index.json / 导出清单.csv / HTML

用法：
    py apply_koolearn_tags.py
    py apply_koolearn_tags.py --dry-run     # 只看会改什么
"""
import argparse
import csv
import http.client
import html as html_lib
import json
import os
import re
import shutil
import ssl
import sys
import time
from pathlib import Path

HOST = "liuxue.koolearn.com"
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36")
HERE = os.path.dirname(os.path.abspath(__file__))
# OUT = os.path.abspath(os.path.join(HERE, ".."))
# 2027-01-11：标签工具编辑题库，预览和清单写入抓取归档。
sys.path.insert(0, os.path.dirname(HERE))
from scraper_paths import PROJECT, export_html

OUT = PROJECT / "library" / "banks" / "writing"
ARCHIVE = PROJECT / "library" / "archive" / "剑雅真题" / "Writing" / "scraper-exports"

# koolearn 的书号；剑21 我们没抓，留着无妨
BOOK_IDS = {21: 3183, 20: 2742, 19: 2439, 18: 1405, 17: 1259, 16: 1086, 15: 662,
            14: 663, 13: 672, 12: 678, 11: 679, 10: 680, 9: 681, 8: 682, 7: 683,
            6: 684, 5: 685}

# 展示顺序（koolearn 的标签体系）
ORDER_T1 = ["曲线图", "柱状图", "饼状图", "流程图", "地图", "表格", "混合图"]
ORDER_T2 = ["利弊比较题", "同意与否题", "报告类", "双边讨论题"]


def clean(s):
    s = re.sub(r"<[^>]+>", " ", s)
    s = s.replace("&nbsp;", " ").replace("&amp;", "&")
    for a, b in [("&rsquo;", "'"), ("&#39;", "'"), ("&ldquo;", '"'), ("&rdquo;", '"')]:
        s = s.replace(a, b)
    return re.sub(r"\s+", " ", s).strip()


def fetch_tags():
    conn = http.client.HTTPSConnection(HOST, 443, timeout=40, context=ssl.create_default_context())
    tags = {}
    for book, bid in sorted(BOOK_IDS.items()):
        html = None
        for _ in range(3):
            try:
                conn.request("GET", "/ielts/write-0-%d-0/" % bid,
                             headers={"User-Agent": UA, "Accept": "text/html,*/*",
                                      "Accept-Language": "zh-CN,zh;q=0.9", "Connection": "keep-alive"})
                html = conn.getresponse().read().decode("utf-8", "replace")
                break
            except Exception:
                time.sleep(1.5)
        if not html:
            print("  ! 剑%s 拉取失败" % book)
            continue
        n = 0
        for _pid, inner in re.findall(r'href="/ielts/write/(\d+)\.html"[^>]*>(.*?)</a>', html, re.S):
            m = re.match(r"^(C\d+-T\d+-T[12])\s+(.*)$", clean(inner))
            if not m:
                continue
            tags[m.group(1)] = [x for x in m.group(2).split(" ") if x]
            n += 1
        print("  剑%-2d -> %d 题" % (book, n))
    return tags


def key_of(code):
    """C20T1W1 -> (book, test, task)"""
    if not isinstance(code, str):
        return None
    m = re.match(r"C(\d+)T(\d+)W([12])", code)
    return (int(m.group(1)), int(m.group(2)), int(m.group(3))) if m else None


def lookup(tags, code):
    k = key_of(code)
    if not k:
        return None, None
    book, test, task = k
    direct = "C%d-T%d-T%d" % (book, test, task)
    if direct in tags:
        return direct, tags[direct]
    # ieltscat 的剑雅12 用 Test 5-8 表示 T1-T4
    if book == 12 and 5 <= test <= 8:
        alt = "C12-T%d-T%d" % (test - 4, task)
        if alt in tags:
            return alt, tags[alt]
    return None, None


HTML_TPL = """<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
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
    return HTML_TPL % {
        "title": html_lib.escape("%s %s %s" % (m.get("task"), m.get("category"), m.get("code"))),
        "sub": sub,
        "prompt": prompt,
        "model": "\n".join(models) or "<p>（无）</p>",
    }


def safe(name):
    return re.sub(r'[\\/:*?"<>|]+', "_", str(name or "")).strip() or "untitled"


def reorganize(out_dir):
    """按 meta.task / meta.category 把 JSON、HTML、图片目录移到对应分类目录。"""
    moved = 0
    for root, _d, fs in os.walk(out_dir):
        for f in fs:
            if not f.endswith(".json") or f == "_index.json":
                continue
            p = os.path.join(root, f)
            with open(p, "r", encoding="utf-8") as fh:
                rec = json.load(fh)
            m = rec.get("meta") or {}
            task, cat = m.get("task"), m.get("category")
            if task not in ("Task 1", "Task 2") or not cat:
                continue
            target = os.path.join(out_dir, task, safe(cat))
            if os.path.abspath(root) == os.path.abspath(target):
                continue
            os.makedirs(target, exist_ok=True)
            stem = os.path.splitext(f)[0]

            shutil.move(p, os.path.join(target, f))
            hp = os.path.join(root, stem + ".html")
            if os.path.exists(hp):
                shutil.move(hp, os.path.join(target, stem + ".html"))
            fd = os.path.join(root, stem + "_files")
            if os.path.isdir(fd):
                dst = os.path.join(target, stem + "_files")
                if os.path.isdir(dst):
                    shutil.rmtree(dst)
                shutil.move(fd, dst)
            moved += 1
            print("  %-9s -> %s/%s" % (m.get("code"), task, cat))

    # 清掉搬空的旧目录
    for root, _dirs, _files in os.walk(out_dir, topdown=False):
        if os.path.abspath(root) == os.path.abspath(out_dir):
            continue
        try:
            if not os.listdir(root):
                os.rmdir(root)
        except OSError:
            pass
    return moved


def main():
    ap = argparse.ArgumentParser(description="用 koolearn 的标签覆盖写作 JSON")
    ap.add_argument("--out")
    ap.add_argument("--archive-out")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--no-html", action="store_true")
    ap.add_argument("--reorganize", action="store_true",
                    help="按新标签把文件移到 Task 1|2/<分类>/ 目录")
    args = ap.parse_args()
    explicit_out = args.out is not None
    args.out = str(Path(args.out or OUT).resolve())
    archive = Path(args.archive_out or (args.out if explicit_out else ARCHIVE)).resolve()

    print("拉取 koolearn 标签…")
    tags = fetch_tags()
    print("标签总数:", len(tags))

    files = []
    for root, _d, fs in os.walk(args.out):
        for f in fs:
            if f.endswith(".json") and f != "_index.json":
                files.append(os.path.join(root, f))
    files.sort()

    changed = miss = 0
    misses = []
    for p in files:
        with open(p, "r", encoding="utf-8") as f:
            rec = json.load(f)
        meta = rec.get("meta") or {}
        code = meta.get("code")
        kkey, tgs = lookup(tags, code)
        if not tgs:
            miss += 1
            misses.append(code)
            meta["tagSource"] = "ieltscat（koolearn 未收录）"
            meta.setdefault("categoryIeltscat", meta.get("category"))
            meta.setdefault("topicsIeltscat", meta.get("topics") or [])
            # 2027-01-11：未匹配条目也遵守只读试运行规则。
            if not args.dry_run:
                with open(p, "w", encoding="utf-8") as f:
                    json.dump(rec, f, ensure_ascii=False, indent=1)
            continue

        # 保留原值，写入新值
        if "categoryIeltscat" not in meta:
            meta["categoryIeltscat"] = meta.get("category")
            meta["topicsIeltscat"] = meta.get("topics") or []
        meta["koolearnCode"] = kkey
        meta["tags"] = tgs
        meta["category"] = tgs[0]
        meta["topics"] = tgs[1:] if len(tgs) > 1 else []
        meta["tagSource"] = "liuxue.koolearn.com"
        rec["meta"] = meta

        if not args.dry_run:
            with open(p, "w", encoding="utf-8") as f:
                json.dump(rec, f, ensure_ascii=False, indent=1)
            # HTML 在目录重排结束后统一生成。
        changed += 1
        print("  %-9s -> %-11s %s" % (code, kkey, " / ".join(tgs)))

    print("\n已更新 %d 个，未匹配 %d 个 %s" % (changed, miss, misses))

    if args.dry_run:
        return

    if args.reorganize:
        print("\n按新标签重排目录…")
        n = reorganize(args.out)
        print("  移动 %d 个" % n)

    # 重建索引 + 清单（重排后要重新扫描，不能再用旧路径列表）
    rows = []
    for root_, _dirs, fnames in os.walk(args.out):
        for fn in fnames:
            if not fn.endswith(".json") or fn == "_index.json":
                continue
            p = os.path.join(root_, fn)
            with open(p, "r", encoding="utf-8") as f:
                rec = json.load(f)
            m = rec.get("meta") or {}
            if not args.no_html:
                export_html(build_html(rec), p, args.out, archive)
            rows.append({
                "task": m.get("task"), "category": m.get("category"),
                "topics": m.get("topics") or [], "code": m.get("code"),
                "book": m.get("book"), "questionId": m.get("questionId"),
                "tags": m.get("tags") or [],
                "modelBand": [a.get("band") for a in (rec.get("modelAnswer") or []) if a.get("band")],
                "file": os.path.relpath(p, args.out).replace("\\", "/"),
            })

    def key(r):
        t = 1 if r.get("task") == "Task 1" else 2
        order = ORDER_T1 if t == 1 else ORDER_T2
        try:
            ci = order.index(r.get("category"))
        except ValueError:
            ci = 99
        return (t, ci, str(r.get("code")))
    rows.sort(key=key)

    archive.mkdir(parents=True, exist_ok=True)
    with open(archive / "_index.json", "w", encoding="utf-8") as f:
        json.dump(rows, f, ensure_ascii=False, indent=1)
    with open(archive / "导出清单.csv", "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["Task", "题型/图表", "话题", "题号", "来源", "questionId", "范文Band", "全部标签", "文件"])
        for r in rows:
            w.writerow([r["task"], r["category"], "/".join(r["topics"]), r["code"], r["book"],
                        r["questionId"], "/".join(r["modelBand"]), "/".join(r["tags"]), r["file"]])
    print("索引：%d 条" % len(rows))


if __name__ == "__main__":
    main()
