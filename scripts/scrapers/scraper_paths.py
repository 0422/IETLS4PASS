"""2027-01-11：抓取工具共用本机凭据和归档预览的目录规则。"""

from html import escape, unescape
from pathlib import Path
from urllib.parse import quote, unquote, urlsplit
import os
import re

PROJECT = Path(__file__).resolve().parents[2]


def cookie_file(explicit, name, legacy):
    if explicit is not None:
        return Path(explicit)
    current = PROJECT / ".local" / "secrets" / "scrapers" / (name + ".txt")
    # 2027-01-11：旧说明曾使用 scripts/cookie.txt，仍接受已存在的本机文件。
    return next((candidate for candidate in (current, Path(legacy), PROJECT / "scripts" / "cookie.txt") if candidate.is_file()), current)


def export_html(html, source_json, bank_root, archive_root, audio_file=None):
    source = Path(source_json)
    target = Path(archive_root) / source.relative_to(bank_root).with_suffix(".html")
    target.parent.mkdir(parents=True, exist_ok=True)

    def local_reference(match):
        prefix, mark, value = match.groups()
        url = urlsplit(unescape(value))
        if url.scheme or url.netloc or url.path.startswith("/") or not url.path:
            return match.group(0)
        local = audio_file if audio_file is not None and match.group(0).lower().startswith("<audio") else source.parent / unquote(url.path)
        if not local.is_file():
            return match.group(0)
        try:
            rewritten = quote(Path(os.path.relpath(local, target.parent)).as_posix(), safe="/")
        except ValueError:
            rewritten = local.resolve().as_uri()
        return prefix + mark + escape(rewritten, quote=True) + mark

    # 2027-01-11：只处理真正的 src 属性，按原始引号识别带标点的文件名。
    html = re.sub(r"(<(?:img|audio)\b[^>]*?\ssrc\s*=\s*)([\"'])(.*?)\2", local_reference, html, flags=re.I | re.S)
    target.write_text(html, encoding="utf-8")
