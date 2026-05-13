"""Multi-site image downloader — Streamlit web UI"""

import queue
import threading
import time
from pathlib import Path

import streamlit as st

from downloader import (
    DEFAULT_FILENAME_FORMAT,
    FILENAME_PRESETS,
    detect_adapter,
    download_range,
    fetch_posts,
    load_history,
    total_pages,
)

st.set_page_config(page_title="Image Downloader", page_icon="🖼️", layout="centered")
st.title("Image Downloader")

tab_dl, tab_batch, tab_hist = st.tabs(["⬇️ Download", "📦 Batch", "📋 History"])


# ── Helpers ────────────────────────────────────────────────────────────────────

SITE_POST_BASE = {
    "danbooru": "https://danbooru.donmai.us/posts/{}",
    "yande.re":  "https://yande.re/post/show/{}",
}

def build_tags(base: str, rating: str, min_score: int) -> str:
    parts = [base]
    if rating != "All":
        rating_map = {"Safe": "s", "Questionable": "q", "Explicit": "e"}
        parts.append(f"rating:{rating_map[rating]}")
    if min_score > 0:
        parts.append(f"score:>={min_score}")
    return " ".join(parts)


def run_download(tags, output, size, page_from, page_to, save_metadata,
                 filename_format, adapter, log_q, done_event, result_box):
    try:
        stats = download_range(
            tags, output, size, page_from, page_to, 0.5,
            filename_format=filename_format,
            callback=lambda m: log_q.put(m),
            save_metadata=save_metadata,
            adapter=adapter,
        )
        log_q.put(f"\n✅ Done — downloaded: {stats['downloaded']}, skipped: {stats['skipped']}, failed: {stats['failed']}")
        result_box.append(stats.get("results", []))
    except Exception as e:
        log_q.put(f"❌ Fatal error: {e}")
    finally:
        done_event.set()


def render_results(results: list[dict], site: str):
    if not results:
        return
    base  = SITE_POST_BASE.get(site, SITE_POST_BASE["danbooru"])
    icons = {"downloaded": "✅", "skipped": "⏭", "failed": "❌"}
    lines = ["| | Post | Status | Detail |", "|---|---|---|---|"]
    for r in results:
        icon = icons.get(r["status"], "")
        link = f"[{r['id']}]({base.format(r['id'])})"
        lines.append(f"| {icon} | {link} | {r['status']} | {r['reason']} |")
    st.markdown("\n".join(lines))


# ── Download tab ───────────────────────────────────────────────────────────────

with tab_dl:
    url_input = st.text_input(
        "URL 或 Tags（支援 Danbooru / yande.re）",
        placeholder="https://yande.re/post?tags=katagiri_hinata  或  x4824",
    )
    adapter, base_tags, start_page = detect_adapter(url_input) if url_input.strip() else (None, "", 1)

    # Filters (shown immediately)
    with st.expander("Filters", expanded=True):
        col_r, col_s = st.columns(2)
        rating = col_r.selectbox("Rating", ["All", "Safe", "Questionable", "Explicit"])
        min_score = col_s.slider("Min score", 0, 100, 0, step=5)

    effective_tags = build_tags(base_tags, rating, min_score) if base_tags else ""

    if effective_tags and effective_tags != base_tags:
        st.caption(f"Effective tags: `{effective_tags}`")

    if adapter:
        st.caption(f"偵測到：**{adapter.name}**")

    if st.button("Analyze", disabled=not bool(base_tags)):
        with st.spinner("Fetching…"):
            try:
                count, pages = total_pages(effective_tags, adapter)
                posts_preview = fetch_posts(effective_tags, page=start_page, adapter=adapter)
                st.session_state["count"]   = count
                st.session_state["pages"]   = pages
                st.session_state["tags"]    = effective_tags
                st.session_state["adapter"] = adapter
                st.session_state["start_page"] = start_page
                st.session_state["preview"] = posts_preview
            except Exception as e:
                st.error(f"Error: {e}")

    # Results
    if st.session_state.get("tags") == effective_tags and "adapter" in st.session_state:
        count   = st.session_state["count"]
        pages   = st.session_state["pages"]
        adapter = st.session_state["adapter"]
        s_page  = st.session_state.get("start_page", 1)

        if count:
            st.success(f"**{adapter.name}** · **{count}** posts · **{pages}** pages")
        else:
            st.info(f"**{adapter.name}** · 總數未知，將下載至無資料為止")

        # Thumbnail preview
        preview_posts = st.session_state.get("preview", [])
        if preview_posts:
            st.markdown("**Preview** (first page)")
            cols = st.columns(5)
            shown = 0
            for post in preview_posts:
                url = post.get("preview_url") or post.get("preview_file_url")
                if url and shown < 10:
                    with cols[shown % 5]:
                        st.image(url)
                    shown += 1

        st.divider()

        # Options
        col1, col2 = st.columns(2)
        with col1:
            size = st.radio("Image size", ["Large", "Original (fallback to large)"])
            size_val = "original" if size.startswith("Original") else "large"
            save_metadata = st.checkbox("Save metadata JSON alongside images")

        with col2:
            page_mode = st.radio("Pages", ["All", "Custom range"])
            if page_mode == "Custom range":
                max_p = pages or 999
                pf, pt = st.columns(2)
                page_from = pf.number_input("From", 1, max_p, s_page)
                page_to   = pt.number_input("To",   1, max_p, max_p)
            else:
                page_from = s_page
                page_to   = pages  # None = paginate until empty

        # Filename format
        preset_labels = [f"{fmt}  →  {example}" for fmt, example in FILENAME_PRESETS.items()]
        preset_fmts   = list(FILENAME_PRESETS.keys())
        preset_choice = st.selectbox("Filename format", preset_labels + ["Custom..."])
        if preset_choice == "Custom...":
            filename_format = st.text_input(
                "Custom format",
                value=DEFAULT_FILENAME_FORMAT,
                help="Available: {id} {artist} {character} {series} {rating} {score} {md5}",
            )
        else:
            filename_format = preset_fmts[preset_labels.index(preset_choice)]
        st.caption(f"Preview: `{filename_format}.jpg`")

        output_dir = st.text_input("Output folder",
                                   value=str(Path(__file__).parent / "downloads"))
        if page_to is None:
            st.caption(f"頁數未知，將下載至無資料為止 → `{output_dir}/{{artist}}/filename`")
        else:
            st.caption(f"Up to **{(page_to - page_from + 1) * adapter.per_page}** images → `{output_dir}/{{artist}}/filename`")

        if st.button("⬇️ Download", type="primary"):
            log_box  = st.empty()
            progress = st.progress(0)
            status   = st.empty()

            log_lines: list[str] = []
            log_q: queue.Queue   = queue.Queue()
            done       = threading.Event()
            result_box: list     = []   # worker writes stats["results"] here
            total      = (page_to - page_from + 1) if page_to else None

            threading.Thread(
                target=run_download,
                args=(effective_tags, output_dir, size_val, page_from, page_to,
                      save_metadata, filename_format, adapter, log_q, done, result_box),
                daemon=True,
            ).start()

            pages_done = 0
            while not done.is_set() or not log_q.empty():
                try:
                    msg = log_q.get(timeout=0.1)
                    log_lines.append(msg)
                    log_box.code("\n".join(log_lines[-40:]))
                    if "[Page" in msg:
                        pages_done += 1
                        if total:
                            progress.progress(min(pages_done / total, 1.0))
                            status.caption(f"Page {pages_done} / {total}")
                        else:
                            status.caption(f"Page {pages_done} / ?")
                except queue.Empty:
                    pass
                time.sleep(0.05)

            progress.progress(1.0)

            # Results table with clickable links
            if result_box:
                st.markdown("---")
                st.markdown("### Results")
                render_results(result_box[0], adapter.name)


# ── Batch tab ──────────────────────────────────────────────────────────────────

with tab_batch:
    st.markdown("每行一個 URL 或 tag，依序下載。")
    batch_input = st.text_area("URLs / Tags（每行一個）", height=150,
                               placeholder="x4824\nhttps://danbooru.donmai.us/posts?tags=igarashi_kyouhei\nkatagiri_hinata")
    col_b1, col_b2 = st.columns(2)
    batch_size     = col_b1.radio("Image size", ["Large", "Original"], key="batch_size")
    batch_size_val = "original" if batch_size == "Original" else "large"
    batch_pages    = col_b2.number_input("Max pages per tag", 1, 100, 5)
    batch_output   = st.text_input("Output folder", value=str(Path(__file__).parent / "downloads"),
                                   key="batch_output")
    batch_metadata = st.checkbox("Save metadata JSON", key="batch_meta")

    if st.button("⬇️ Start Batch", type="primary"):
        lines = [parse_input(l) for l in batch_input.strip().splitlines() if l.strip()]
        if not lines:
            st.warning("請輸入至少一個 tag 或 URL")
        else:
            for idx, tag in enumerate(lines):
                st.markdown(f"**[{idx+1}/{len(lines)}] `{tag}`**")
                try:
                    b_adapter, b_tags, b_start = detect_adapter(tag)
                    count, pages = total_pages(b_tags, b_adapter)
                    page_to = min(batch_pages, pages) if pages else batch_pages
                    out = batch_output
                    st.caption(f"[{b_adapter.name}] {count or '?'} posts, pages 1–{page_to} → {out}/{{artist}}/filename")

                    log_box  = st.empty()
                    progress = st.progress(0)
                    log_lines: list[str] = []
                    log_q: queue.Queue   = queue.Queue()
                    done = threading.Event()

                    threading.Thread(
                        target=run_download,
                        args=(b_tags, out, batch_size_val, b_start, page_to, batch_metadata,
                              DEFAULT_FILENAME_FORMAT, b_adapter, log_q, done, []),
                        daemon=True,
                    ).start()

                    pages_done = 0
                    while not done.is_set() or not log_q.empty():
                        try:
                            msg = log_q.get(timeout=0.1)
                            log_lines.append(msg)
                            log_box.code("\n".join(log_lines[-20:]))
                            if "[Page" in msg:
                                pages_done += 1
                                progress.progress(min(pages_done / page_to, 1.0))
                        except queue.Empty:
                            pass
                        time.sleep(0.05)
                    progress.progress(1.0)
                except Exception as e:
                    st.error(f"Error on `{tag}`: {e}")


# ── History tab ────────────────────────────────────────────────────────────────

with tab_hist:
    history = load_history()
    if not history:
        st.info("尚無下載紀錄")
    else:
        st.caption(f"共 {len(history)} 筆紀錄")
        for entry in history:
            with st.container(border=True):
                c1, c2, c3 = st.columns([3, 2, 2])
                c1.markdown(f"**`{entry['tags']}`**")
                c2.caption(entry["timestamp"])
                c3.caption(f"pages {entry['pages']} · {entry['size']}")
                st.caption(
                    f"✅ {entry['downloaded']} downloaded  "
                    f"⏭ {entry['skipped']} skipped  "
                    f"❌ {entry['failed']} failed  →  `{entry['output']}`"
                )
        if st.button("清除歷史"):
            from downloader import HISTORY_FILE
            HISTORY_FILE.unlink(missing_ok=True)
            st.rerun()
