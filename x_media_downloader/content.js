// ── 本地購物車 URL 集合（用於 F5 後還原按鈕狀態）─────────────────────────────
const cartedUrls = new Set();

// ── 攔截快取：tweetId → [{type, url, tweetId, ext}, ...] ─────────────────────
const tweetMediaCache = new Map();

window.addEventListener('message', (e) => {
  if (e.source !== window || !e.data?.__xdl__) return;
  for (const item of (e.data.items || [])) {
    if (!item.tweetId) continue;
    if (!tweetMediaCache.has(item.tweetId)) tweetMediaCache.set(item.tweetId, []);
    const list = tweetMediaCache.get(item.tweetId);
    if (!list.some(x => x.url === item.url)) list.push(item);
  }
});

chrome.runtime.sendMessage({ type: 'GET_CART_URLS' }, (res) => {
  if (!res?.urls?.length) return;
  for (const url of res.urls) cartedUrls.add(url);
  // 補標已存在的按鈕
  document.querySelectorAll('.__xdl_btn__[data-in-cart="false"]').forEach(btn => {
    const origUrl = btnOrigUrl(btn);
    if (origUrl && cartedUrls.has(origUrl)) setBtnAdded(btn);
  });
});

function btnOrigUrl(btn) {
  const img = btn.closest('[role="listitem"], li')
    ?.querySelector('img[src*="pbs.twimg.com/media/"]');
  if (!img) return null;
  const keyMatch = img.src.match(/pbs\.twimg\.com\/media\/([^?&]+)/);
  if (!keyMatch) return null;
  const fmt = (img.src.match(/[?&]format=(\w+)/) || [])[1] || 'jpg';
  return `https://pbs.twimg.com/media/${keyMatch[1]}?format=${fmt}&name=orig`;
}

// ── Cart button helpers ───────────────────────────────────────────────────────
function setBtnEmpty(btn) {
  btn.textContent = '+';
  btn.dataset.inCart = 'false';
  Object.assign(btn.style, {
    background: 'rgba(0,0,0,0.6)',
    border: '2px solid rgba(255,255,255,0.7)',
  });
}

function setBtnAdded(btn) {
  btn.textContent = '✓';
  btn.dataset.inCart = 'true';
  Object.assign(btn.style, {
    background: 'rgba(29,155,240,0.85)',
    border: '2px solid #1d9bf0',
  });
}

// ── Cart buttons on photo thumbnails ─────────────────────────────────────────
const injected = new WeakSet();

function injectButtons() {
  document.querySelectorAll('a[href*="/status/"] img[src*="pbs.twimg.com/media/"]').forEach(img => {
    if (injected.has(img)) return;
    injected.add(img);

    const container = img.closest('[role="listitem"]') || img.closest('li');
    if (!container || container.querySelector('.__xdl_btn__')) return;

    container.style.position = 'relative';

    const rawUrl = img.src;
    const keyMatch = rawUrl.match(/pbs\.twimg\.com\/media\/([^?&]+)/);
    if (!keyMatch) return;

    const fmt = (rawUrl.match(/[?&]format=(\w+)/) || [])[1] || 'jpg';
    const origUrl = `https://pbs.twimg.com/media/${keyMatch[1]}?format=${fmt}&name=orig`;

    const link = img.closest('a[href*="/status/"]');
    const tweetId = (link?.pathname?.match(/status\/(\d+)/) || [])[1] || Date.now().toString();

    const btn = document.createElement('button');
    btn.className = '__xdl_btn__';
    Object.assign(btn.style, {
      position: 'absolute', top: '6px', right: '6px', zIndex: '9999',
      width: '28px', height: '28px', borderRadius: '50%',
      fontSize: '18px', lineHeight: '1', cursor: 'pointer',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      color: '#fff', pointerEvents: 'all',
    });
    if (cartedUrls.has(origUrl)) setBtnAdded(btn); else setBtnEmpty(btn);

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();

      if (btn.dataset.inCart === 'true') {
        chrome.runtime.sendMessage({ type: 'REMOVE_TWEET', tweetId });
        cartedUrls.delete(origUrl);
        setBtnEmpty(btn);
      } else {
        const cachedItems = tweetMediaCache.get(tweetId);
        const items = cachedItems?.length > 0
          ? cachedItems
          : [{ type: 'image', url: origUrl, tweetId, ext: fmt === 'png' ? 'png' : 'jpg' }];
        chrome.runtime.sendMessage({ type: 'ADD_MEDIA', items });
        for (const item of items) cartedUrls.add(item.url);
        setBtnAdded(btn);
      }
    });

    container.appendChild(btn);
  });
}

injectButtons();
injectVideoDownloadBtns();

new MutationObserver(() => {
  injectButtons();
  injectVideoDownloadBtns();
}).observe(document.body || document.documentElement, {
  subtree: true, childList: true,
});

// ── Video direct-download buttons ────────────────────────────────────────────
const injectedVideos = new WeakSet();

function getVideoTweetId(video) {
  const article = video.closest('article') || video.closest('[data-testid="tweet"]');
  if (article) {
    const link = article.querySelector('a[href*="/status/"]');
    const m = link?.pathname?.match(/status\/(\d+)/);
    if (m) return m[1];
  }
  return (
    location.pathname.match(/status\/(\d+)/)?.[1] ||
    document.querySelector('a[href*="/analytics"]')?.pathname?.match(/status\/(\d+)/)?.[1] ||
    null
  );
}

function injectVideoDownloadBtns() {
  document.querySelectorAll('video').forEach(video => {
    if (injectedVideos.has(video)) return;
    injectedVideos.add(video);

    const tweetId = getVideoTweetId(video);
    if (!tweetId) return;

    const container =
      video.closest('[data-testid="videoComponent"]') ||
      video.closest('[data-testid="tweetPhoto"]') ||
      video.parentElement;
    if (!container || container.querySelector('.__xdl_vid_btn__')) return;

    if (window.getComputedStyle(container).position === 'static') {
      container.style.position = 'relative';
    }

    const btn = document.createElement('button');
    btn.className = '__xdl_vid_btn__';
    btn.title = '下載影片';
    btn.textContent = '⬇';
    Object.assign(btn.style, {
      position: 'absolute', bottom: '48px', right: '10px', zIndex: '9999',
      width: '36px', height: '36px', borderRadius: '50%',
      fontSize: '17px', lineHeight: '1', cursor: 'pointer',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      color: '#fff', background: 'rgba(0,0,0,0.65)',
      border: '2px solid rgba(255,255,255,0.8)',
      backdropFilter: 'blur(4px)', pointerEvents: 'all',
    });

    btn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      let videoItems = tweetMediaCache.get(tweetId)?.filter(i => i.type === 'video' || i.type === 'gif');

      if (!videoItems?.length) {
        btn.textContent = '…';
        await new Promise(r => setTimeout(r, 1000));
        videoItems = tweetMediaCache.get(tweetId)?.filter(i => i.type === 'video' || i.type === 'gif');
      }

      if (videoItems?.length) {
        const username = location.pathname.match(/\/([\w]+)\/status/)?.[1] ?? 'x';
        chrome.runtime.sendMessage({ type: 'DOWNLOAD_ALL', items: videoItems, folder: `x_${username}` });
        btn.textContent = '✓';
        btn.style.background = 'rgba(0,186,124,0.85)';
        btn.style.border = '2px solid #00ba7c';
        setTimeout(() => {
          btn.textContent = '⬇';
          btn.style.background = 'rgba(0,0,0,0.65)';
          btn.style.border = '2px solid rgba(255,255,255,0.8)';
        }, 2500);
      } else {
        btn.textContent = '✗';
        setTimeout(() => { btn.textContent = '⬇'; }, 2000);
      }
    }, true);

    container.appendChild(btn);
  });
}

// ── Carousel（多圖展開）偵測 ──────────────────────────────────────────────────
let carouselFloatBtn = null;
let carouselBtnKey = '';

function checkCarousel() {
  const carousel = document.querySelector('[aria-roledescription="carousel"]');

  if (!carousel) {
    if (carouselFloatBtn) { carouselFloatBtn.remove(); carouselFloatBtn = null; carouselBtnKey = ''; }
    return;
  }

  const imgEls = [...carousel.querySelectorAll('img[src*="pbs.twimg.com/media/"]')];
  if (imgEls.length === 0) return;

  const totalSlides = carousel.querySelectorAll('ul[role="list"] > li[role="listitem"]').length || imgEls.length;

  const tweetId =
    document.querySelector('a[href*="/analytics"]')?.pathname?.match(/status\/(\d+)/)?.[1] ||
    document.querySelector('a[href*="/status/"][href*="/photo/"]')?.pathname?.match(/status\/(\d+)/)?.[1] ||
    location.pathname.match(/status\/(\d+)/)?.[1] ||
    'unknown';

  const cachedItems = tweetMediaCache.get(tweetId);
  const items = [];
  if (cachedItems?.length > 0) {
    items.push(...cachedItems);
  } else {
    imgEls.forEach(img => {
      const keyMatch = img.src.match(/pbs\.twimg\.com\/media\/([^?&]+)/);
      if (!keyMatch) return;
      const fmt = (img.src.match(/[?&]format=(\w+)/) || [])[1] || 'jpg';
      items.push({
        type: 'image',
        url: `https://pbs.twimg.com/media/${keyMatch[1]}?format=${fmt}&name=orig`,
        tweetId,
        ext: fmt === 'png' ? 'png' : 'jpg',
      });
    });
  }

  if (items.length === 0) return;

  const key = tweetId + ':' + items.length + ':' + totalSlides;
  if (carouselBtnKey === key) return;
  carouselBtnKey = key;

  if (carouselFloatBtn) carouselFloatBtn.remove();

  const allLoaded = items.length >= totalSlides;
  const label = allLoaded
    ? `⬇ 加入全部 ${items.length} 張`
    : `⬇ 加入 ${items.length} / ${totalSlides} 張（請繼續滑動）`;

  const btn = document.createElement('button');
  carouselFloatBtn = btn;
  btn.textContent = label;
  Object.assign(btn.style, {
    position: 'fixed', bottom: '72px', left: '50%',
    transform: 'translateX(-50%)',
    zIndex: '2147483647',
    padding: '9px 22px',
    background: allLoaded ? 'rgba(29,155,240,0.92)' : 'rgba(80,80,90,0.92)',
    color: '#fff', border: 'none', borderRadius: '999px',
    fontSize: '14px', fontWeight: 'bold', cursor: 'pointer',
    backdropFilter: 'blur(6px)',
    boxShadow: '0 2px 12px rgba(0,0,0,0.6)',
    pointerEvents: 'all',
  });

  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();

    chrome.runtime.sendMessage({ type: 'ADD_MEDIA', items });
    btn.textContent = `✓ 已加入 ${items.length} 張`;
    btn.style.background = 'rgba(0,186,124,0.92)';
    btn.disabled = true;
    setTimeout(() => {
      if (carouselFloatBtn === btn) { btn.remove(); carouselFloatBtn = null; carouselBtnKey = ''; }
    }, 2000);
  }, true);

  document.body.appendChild(btn);
}

new MutationObserver(checkCarousel).observe(document.body || document.documentElement, {
  subtree: true, childList: true,
});

// ── Listen for clear-all from popup ──────────────────────────────────────────
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'CART_CLEARED') {
    cartedUrls.clear();
    document.querySelectorAll('.__xdl_btn__[data-in-cart="true"]').forEach(setBtnEmpty);
  }
});

