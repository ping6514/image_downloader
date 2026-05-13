const mainEl   = document.getElementById('main');
const hintEl   = document.getElementById('hint');
const pageInfo = document.getElementById('page-info');
const cntImg   = document.getElementById('cnt-img');
const cntVid   = document.getElementById('cnt-vid');
const cntGif   = document.getElementById('cnt-gif');
const folderIn = document.getElementById('folder');
const dlBtn    = document.getElementById('dl-btn');
const clearBtn = document.getElementById('clear-btn');
const barWrap  = document.getElementById('bar-wrap');
const bar      = document.getElementById('bar');
const statusEl = document.getElementById('status');

let allItems   = [];
let activeType = 'all';
let currentTab = null;

// ── Init ───────────────────────────────────────────────────────────────────────

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url?.match(/https?:\/\/(x|twitter)\.com/)) return;
  currentTab = tab;

  // Ask background for collected media
  chrome.runtime.sendMessage({ type: 'GET_MEDIA' });
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'MEDIA_LIST') {
    allItems = msg.items;
    render();
  }
  if (msg.type === 'DOWNLOAD_DONE') {
    statusEl.textContent = '✅ 下載完成！';
    bar.style.width = '100%';
    dlBtn.disabled = false;
  }
});

function render() {
  const imgs = allItems.filter(i => i.type === 'image');
  const vids = allItems.filter(i => i.type === 'video');
  const gifs = allItems.filter(i => i.type === 'gif');

  cntImg.textContent = imgs.length;
  cntVid.textContent = vids.length;
  cntGif.textContent = gifs.length;

  const filtered = activeType === 'all' ? allItems
    : allItems.filter(i => i.type === activeType);

  const urlMatch = currentTab?.url?.match(/\/([\w]+)\/media/);
  const username = urlMatch?.[1] ?? '';
  pageInfo.textContent = username ? `@${username}` : currentTab?.url ?? '';
  folderIn.value = username ? `x_${username}` : 'x_media';

  mainEl.style.display = allItems.length ? 'block' : 'none';
  hintEl.style.display = allItems.length ? 'none' : 'block';
  dlBtn.disabled = filtered.length === 0;
  dlBtn.textContent = `⬇ 下載 ${filtered.length} 個`;
}

// ── Filters ────────────────────────────────────────────────────────────────────

document.querySelectorAll('.filter-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    activeType = btn.dataset.type;
    render();
  });
});

// ── Clear cart ────────────────────────────────────────────────────────────────

clearBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'CLEAR_MEDIA' });
  allItems = [];
  statusEl.textContent = '';
  barWrap.style.display = 'none';
  render();
});

// ── Download ───────────────────────────────────────────────────────────────────

dlBtn.addEventListener('click', () => {
  const filtered = activeType === 'all' ? allItems
    : allItems.filter(i => i.type === activeType);
  if (!filtered.length) return;

  dlBtn.disabled = true;
  barWrap.style.display = 'block';
  bar.style.width = '0%';
  statusEl.textContent = `準備下載 ${filtered.length} 個…`;

  // Simulate progress (actual done via DOWNLOAD_DONE message)
  let pct = 0;
  const interval = setInterval(() => {
    pct = Math.min(pct + 100 / filtered.length, 95);
    bar.style.width = pct + '%';
    statusEl.textContent = `下載中… ${Math.round(pct)}%`;
  }, 300);

  chrome.runtime.onMessage.addListener(function once(msg) {
    if (msg.type === 'DOWNLOAD_DONE') {
      clearInterval(interval);
      chrome.runtime.onMessage.removeListener(once);
    }
  });

  const folder = folderIn.value.trim() || 'x_media';
  chrome.runtime.sendMessage({ type: 'DOWNLOAD_ALL', items: filtered, folder });
});

init();
