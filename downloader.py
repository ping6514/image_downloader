#!/usr/bin/env python3
"""Multi-site image downloader — Danbooru / yande.re"""

import json
import math
import re
import socket
import time
import argparse
from datetime import datetime
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from typing import Optional

import requests

HEADERS = {"User-Agent": "Mozilla/5.0 (compatible; manga-dl/1.0)"}


# ── DNS fallback：系統 DNS 失敗時改用 Google DoH ────────────────────────────────
_DOH_CACHE: dict[str, str] = {}
_orig_getaddrinfo = socket.getaddrinfo


def _doh_resolve(hostname: str) -> Optional[str]:
    if hostname in _DOH_CACHE:
        return _DOH_CACHE[hostname]
    try:
        r = requests.get("https://dns.google/resolve",
                         params={"name": hostname, "type": "A"}, timeout=5)
        for a in r.json().get("Answer", []):
            if a.get("type") == 1:
                ip = a.get("data")
                if ip:
                    _DOH_CACHE[hostname] = ip
                    return ip
    except Exception:
        pass
    return None


def _patched_getaddrinfo(host, port, *args, **kwargs):
    try:
        return _orig_getaddrinfo(host, port, *args, **kwargs)
    except socket.gaierror:
        ip = _doh_resolve(host) if isinstance(host, str) else None
        if ip:
            return _orig_getaddrinfo(ip, port, *args, **kwargs)
        raise


socket.getaddrinfo = _patched_getaddrinfo
HISTORY_FILE = Path(__file__).parent / "history.json"
DEFAULT_FILENAME_FORMAT = "{id}"
FILENAME_PRESETS = {
    "{id}":                      "12345.jpg",
    "{artist}_{id}":             "john_doe_12345.jpg",
    "{id}_{artist}":             "12345_john_doe.jpg",
    "{id}_{artist}_{character}": "12345_john_doe_character.jpg",
    "{id}_{rating}_{score}":     "12345_s_42.jpg",
}


# ── Site adapters ──────────────────────────────────────────────────────────────

class SiteAdapter:
    name: str = "base"
    per_page: int = 20
    hostnames: list[str] = []

    def count_posts(self, tags: str) -> Optional[int]:
        return None

    def fetch_posts(self, tags: str, page: int) -> list[dict]:
        raise NotImplementedError

    def get_urls(self, post: dict, size: str) -> tuple:
        """Returns (url, ext)."""
        raise NotImplementedError

    def get_artist_folder(self, post: dict) -> str:
        return "unknown_artist"


class DanbooruAdapter(SiteAdapter):
    name = "danbooru"
    per_page = 20
    hostnames = ["danbooru.donmai.us"]
    BASE = "https://danbooru.donmai.us"

    def count_posts(self, tags: str) -> Optional[int]:
        r = requests.get(f"{self.BASE}/counts/posts.json",
                         params={"tags": tags}, headers=HEADERS, timeout=10)
        r.raise_for_status()
        return r.json()["counts"]["posts"]

    def fetch_posts(self, tags: str, page: int) -> list[dict]:
        r = requests.get(f"{self.BASE}/posts.json",
                         params={"tags": tags, "page": page, "limit": self.per_page},
                         headers=HEADERS, timeout=15)
        r.raise_for_status()
        return r.json()

    def get_urls(self, post: dict, size: str) -> tuple:
        file_ext = post.get("file_ext", "jpg")
        is_video = file_ext in ("mp4", "webm", "zip")  # zip = ugoira

        if size == "original" or is_video:
            # Videos only exist as original; no sample version
            url = post.get("file_url")
            ext = file_ext
            if not url:
                url = post.get("large_file_url")
                ext = file_ext
        else:
            url = post.get("large_file_url")
            ext = "jpg"
        return url, ext

    def get_artist_folder(self, post: dict) -> str:
        artist = (post.get("tag_string_artist") or "").strip()
        return artist.split()[0] if artist else "unknown_artist"


class YandeAdapter(SiteAdapter):
    name = "yande.re"
    per_page = 100
    hostnames = ["yande.re"]
    BASE = "https://yande.re"
    _artist_tags: set[str] = set()  # cached artist tags from search query

    def count_posts(self, tags: str) -> Optional[int]:
        # Scrape HTML for post count
        try:
            r = requests.get(f"{self.BASE}/post",
                             params={"tags": tags}, headers=HEADERS, timeout=10)
            m = re.search(r'([\d,]+)\s*(?:posts?|圖)', r.text)
            if m:
                return int(m.group(1).replace(",", ""))
        except Exception:
            pass
        return None

    def fetch_posts(self, tags: str, page: int) -> list[dict]:
        r = requests.get(f"{self.BASE}/post.json",
                         params={"tags": tags, "page": page, "limit": self.per_page},
                         headers=HEADERS, timeout=15)
        r.raise_for_status()
        return r.json()

    def prime_artist_cache(self, tags: str):
        """Identify which of the search tags are artists (type=1)."""
        self._artist_tags.clear()
        for tag in tags.split():
            try:
                r = requests.get(f"{self.BASE}/tag.json",
                                 params={"name": tag}, headers=HEADERS, timeout=5)
                data = r.json()
                if data and data[0].get("type") == 1:
                    self._artist_tags.add(tag)
            except Exception:
                pass

    def get_urls(self, post: dict, size: str) -> tuple:
        ext = post.get("file_ext", "jpg")
        if size == "original":
            url = post.get("file_url")
        else:
            url = post.get("sample_url") or post.get("file_url")
            ext = "jpg"
        return url, ext

    def get_artist_folder(self, post: dict) -> str:
        if self._artist_tags:
            post_tags = set((post.get("tags") or "").split())
            matched = sorted(post_tags & self._artist_tags)
            if matched:
                return matched[0]
        return "unknown_artist"


# Registry
_ADAPTERS: dict[str, SiteAdapter] = {
    "danbooru": DanbooruAdapter(),
    "yande.re": YandeAdapter(),
}

def detect_adapter(raw: str) -> tuple[SiteAdapter, str, int]:
    """Parse a URL or tag string. Returns (adapter, tags, start_page)."""
    if raw.startswith("http"):
        parsed = urlparse(raw)
        qs = parse_qs(parsed.query)
        tags = qs.get("tags", [""])[0]
        page = int(qs.get("page", [1])[0])
        host = parsed.hostname or ""
        for adapter in _ADAPTERS.values():
            if any(h in host for h in adapter.hostnames):
                return adapter, tags, page
        return _ADAPTERS["danbooru"], tags, page
    return _ADAPTERS["danbooru"], raw.strip(), 1


# ── Public helpers (used by app.py) ───────────────────────────────────────────

def total_pages(tags: str, adapter: Optional[SiteAdapter] = None) -> tuple:
    adapter = adapter or _ADAPTERS["danbooru"]
    count = adapter.count_posts(tags)
    if count is None:
        return None, None
    return count, math.ceil(count / adapter.per_page)


def fetch_posts(tags: str, page: int, adapter: Optional[SiteAdapter] = None) -> list[dict]:
    adapter = adapter or _ADAPTERS["danbooru"]
    return adapter.fetch_posts(tags, page)


# ── Filename formatting ────────────────────────────────────────────────────────

def format_filename(post: dict, fmt: str, ext: str) -> str:
    def first(field: str, fallback: str = "unknown") -> str:
        val = (post.get(field) or "").strip()
        return val.split()[0] if val else fallback

    raw = fmt.format(
        id=post["id"],
        artist=first("tag_string_artist"),
        character=first("tag_string_character", ""),
        series=first("tag_string_copyright", ""),
        rating=post.get("rating", ""),
        score=post.get("score", 0),
        md5=post.get("md5", ""),
    ).strip("_")
    safe = re.sub(r'[<>:"/\\|?*\s]', "_", raw)
    return f"{safe}.{ext}"


# ── History ────────────────────────────────────────────────────────────────────

def load_history() -> list[dict]:
    if HISTORY_FILE.exists():
        return json.loads(HISTORY_FILE.read_text(encoding="utf-8"))
    return []


def append_history(entry: dict):
    history = load_history()
    history.insert(0, entry)
    HISTORY_FILE.write_text(json.dumps(history, ensure_ascii=False, indent=2), encoding="utf-8")


# ── Download ───────────────────────────────────────────────────────────────────

def download_file(url: str, dest: Path, session: requests.Session) -> bool:
    if dest.exists():
        return False
    dest.parent.mkdir(parents=True, exist_ok=True)
    with session.get(url, stream=True, timeout=30) as r:
        r.raise_for_status()
        with open(dest, "wb") as f:
            for chunk in r.iter_content(8192):
                f.write(chunk)
    return True


def download_range(
    tags: str,
    output_dir: str,
    size: str,
    page_from: int,
    page_to: Optional[int],      # None = paginate until empty
    delay: float = 0.5,
    filename_format: str = DEFAULT_FILENAME_FORMAT,
    callback=None,
    save_metadata: bool = False,
    adapter: Optional[SiteAdapter] = None,
) -> dict:
    adapter = adapter or _ADAPTERS["danbooru"]
    output  = Path(output_dir)
    session = requests.Session()
    session.headers.update(HEADERS)
    stats   = {"downloaded": 0, "skipped": 0, "failed": 0, "results": []}

    # Prime artist cache for yande.re
    if isinstance(adapter, YandeAdapter):
        adapter.prime_artist_cache(tags)

    def log(msg):
        callback(msg) if callback else print(msg)

    page    = page_from
    max_p   = page_to if page_to is not None else 99999

    while page <= max_p:
        log(f"\n[Page {page}" + (f"/{page_to}" if page_to else "") + "] fetching posts...")
        posts = adapter.fetch_posts(tags, page)
        if not posts:
            log("No more posts.")
            break

        for post in posts:
            post_id    = post["id"]
            artist_dir = output / adapter.get_artist_folder(post)
            url, ext   = adapter.get_urls(post, size)

            if url is None:
                log(f"  [{post_id}] no URL (requires account)")
                stats["failed"] += 1
                stats["results"].append({"id": post_id, "status": "failed", "reason": "requires account"})
                continue

            dest = artist_dir / format_filename(post, filename_format, ext)
            try:
                downloaded = download_file(url, dest, session)
                if downloaded:
                    log(f"  [{post_id}] -> {artist_dir.name}/{dest.name}")
                    stats["downloaded"] += 1
                    stats["results"].append({"id": post_id, "status": "downloaded", "reason": dest.name})
                    if save_metadata:
                        meta = dest.with_suffix(".json")
                        if not meta.exists():
                            meta.write_text(json.dumps(post, ensure_ascii=False, indent=2), encoding="utf-8")
                else:
                    log(f"  [{post_id}] skipped (exists)")
                    stats["skipped"] += 1
                    stats["results"].append({"id": post_id, "status": "skipped", "reason": "already exists"})
            except Exception as e:
                log(f"  [{post_id}] error: {e}")
                stats["failed"] += 1
                stats["results"].append({"id": post_id, "status": "failed", "reason": str(e)})

            time.sleep(delay)

        time.sleep(1.0)
        page += 1

    append_history({
        "timestamp": datetime.now().strftime("%Y-%m-%d %H:%M"),
        "site": adapter.name,
        "tags": tags,
        "pages": f"{page_from}–{page - 1}",
        "size": size,
        "output": str(output),
        "downloaded": stats["downloaded"],
        "skipped": stats["skipped"],
        "failed": stats["failed"],
    })
    return stats


# ── CLI ────────────────────────────────────────────────────────────────────────

def main():
    p = argparse.ArgumentParser()
    p.add_argument("url_or_tags")
    p.add_argument("-o", "--output", default=str(Path(__file__).parent / "downloads"))
    p.add_argument("-s", "--size", choices=["large", "original"], default="large")
    p.add_argument("-p", "--pages", type=int, default=None)
    p.add_argument("-d", "--delay", type=float, default=0.5)
    p.add_argument("-m", "--metadata", action="store_true")
    args = p.parse_args()

    adapter, tags, start_page = detect_adapter(args.url_or_tags)
    count, pages = total_pages(tags, adapter)
    page_to = min(args.pages, pages) if args.pages and pages else args.pages
    print(f"Site:  {adapter.name}")
    print(f"Tags:  {tags} | {count or '?'} posts")
    download_range(tags, args.output, args.size, start_page, page_to, args.delay,
                   save_metadata=args.metadata, adapter=adapter)


if __name__ == "__main__":
    main()
