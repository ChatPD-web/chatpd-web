"""Read one user-requested arXiv HTML paper. Keep at most one short passage."""

from html.parser import HTMLParser
from http.client import HTTPSConnection
from time import monotonic
from urllib.parse import urlsplit
from threading import BoundedSemaphore
import codecs
import re

slot = BoundedSemaphore(1)
last = 0


class Context(HTMLParser):
    def __init__(self, names):
        super().__init__()
        self.pattern = re.compile(
            r"(?<!\w)(?:" + "|".join(re.escape(n) for n in names) + r")(?!\w)", re.I
        )
        self.paragraph = None
        self.result = None
        self.anchor = ""
        self.section = ""

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag in ("div", "section") and re.fullmatch(
            r"[A-Za-z0-9_.:-]{1,100}", attrs.get("id") or ""
        ):
            self.section = attrs["id"]
        if tag == "p":
            self.paragraph = ""
            self.anchor = attrs.get("id") or self.section

    def handle_data(self, data):
        if self.paragraph is not None and len(self.paragraph) < 12000:
            self.paragraph += data[:12000]

    def handle_endtag(self, tag):
        if tag != "p" or self.paragraph is None or self.result:
            return
        text = " ".join(self.paragraph.split())
        self.paragraph = None
        match = self.pattern.search(text)
        if match and len(text) > 30:
            lo, hi = max(0, match.start() - 135), match.end() + 235
            self.result = dict(
                quote=("…" if lo else "")
                + text[lo:hi]
                + ("…" if hi < len(text) else ""),
                anchor=self.anchor[:100],
            )


def passage(pid, names):
    global last
    if not slot.acquire(False):
        raise TimeoutError()
    try:
        if monotonic() - last < 3:
            raise TimeoutError()
        last = monotonic()
        parser = Context(names)
        path = "/html/" + pid
        for attempt in range(2):
            conn = HTTPSConnection("arxiv.org", timeout=5)
            try:
                conn.request(
                    "GET",
                    path,
                    headers={
                        "User-Agent": "ChatPD-web/1.0 (+https://chatpd-web.github.io/chatpd-web/) (single paper reader)"
                    },
                )
                res = conn.getresponse()
                if res.status in (301, 302, 307, 308):
                    target = urlsplit(res.getheader("Location", ""))
                    if target.netloc not in ("", "arxiv.org") or not re.fullmatch(
                        "/html/" + re.escape(pid) + r"v\d+", target.path
                    ):
                        break
                    path = target.path
                    continue
                if res.status != 200 or res.headers.get_content_type() != "text/html":
                    break
                decode = codecs.getincrementaldecoder("utf8")("replace")
                for _ in range(96):
                    if monotonic() - last > 9:
                        break
                    block = res.read(32768)
                    if not block:
                        break
                    parser.feed(decode.decode(block))
                    if parser.result:
                        return dict(parser.result, path=path)
                break
            finally:
                conn.close()
        return {}
    finally:
        slot.release()
