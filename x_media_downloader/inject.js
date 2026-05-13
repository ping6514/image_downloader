// Runs in PAGE context — intercepts fetch to capture media URLs

(function () {
  if (window.__xdl_injected__) return;
  window.__xdl_injected__ = true;

  // ── fetch 攔截 ──────────────────────────────────────────────────────────────
  const _fetch = window.fetch.bind(window);

  window.fetch = async function (...args) {
    const req = args[0];
    const url = typeof req === 'string' ? req : (req?.url ?? '');
    const res = await _fetch(...args);

    if (isMediaEndpoint(url)) {
      res.clone().json().then(data => {
        const items = [];
        collectMedia(data, items);
        if (items.length > 0) {
          window.postMessage({ __xdl__: true, items }, '*');
        }
      }).catch(() => {});
    }

    return res;
  };

  // ── XHR 攔截（備用）─────────────────────────────────────────────────────────
  const _xhrOpen = XMLHttpRequest.prototype.open;
  const _xhrSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__xdl_url__ = url;
    return _xhrOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function (...args) {
    if (isMediaEndpoint(this.__xdl_url__ || '')) {
      this.addEventListener('load', () => {
        try {
          const data = JSON.parse(this.responseText);
          const items = [];
          collectMedia(data, items);
          if (items.length > 0) {
            window.postMessage({ __xdl__: true, items }, '*');
          }
        } catch (e) {}
      });
    }
    return _xhrSend.call(this, ...args);
  };

  // URL 換頁時重置已見過的集合
  window.addEventListener('message', (e) => {
    if (e.data?.__xdl_reset__) seen.clear();
  });

  function isMediaEndpoint(url) {
    return (
      url.includes('graphql') &&
      (
        url.includes('UserMedia') ||
        url.includes('UserTweets') ||
        url.includes('TweetDetail') ||
        url.includes('HomeTimeline') ||
        url.includes('SearchTimeline')
      )
    );
  }

  // ── Recursive media extractor ───────────────────────────────────────────────

  const seen = new Set();

  function collectMedia(obj, out) {
    if (!obj || typeof obj !== 'object') return;

    if (Array.isArray(obj.extended_entities?.media)) {
      for (const m of obj.extended_entities.media) {
        parseMediaItem(m, obj.id_str, out);
      }
      return;
    }

    if (Array.isArray(obj.entities?.media)) {
      for (const m of obj.entities.media) {
        parseMediaItem(m, obj.id_str, out);
      }
    }

    for (const val of Object.values(obj)) {
      if (val && typeof val === 'object') collectMedia(val, out);
    }
  }

  function parseMediaItem(m, tweetId, out) {
    if (!m?.type) return;
    const id = m.id_str ?? tweetId ?? 'unknown';
    if (seen.has(id + m.media_url_https)) return;
    seen.add(id + m.media_url_https);

    if (m.type === 'photo') {
      // 統一使用 ?format=ext&name=orig 格式，與 DOM 按鈕一致
      const hashMatch = m.media_url_https.match(/\/media\/([^.?]+)\.?(\w+)?/);
      if (!hashMatch) return;
      const hash = hashMatch[1];
      const ext = (hashMatch[2] || 'jpg').toLowerCase();
      out.push({
        type: 'image',
        url: `https://pbs.twimg.com/media/${hash}?format=${ext}&name=orig`,
        tweetId: tweetId ?? id,
        ext,
      });
    } else if (m.type === 'video' || m.type === 'animated_gif') {
      const variants = (m.video_info?.variants ?? [])
        .filter(v => v.content_type === 'video/mp4' && v.bitrate != null)
        .sort((a, b) => b.bitrate - a.bitrate);
      if (variants[0]) {
        out.push({
          type: m.type === 'animated_gif' ? 'gif' : 'video',
          url: variants[0].url.split('?')[0],
          tweetId: tweetId ?? id,
          ext: 'mp4',
        });
      }
    }
  }
})();
