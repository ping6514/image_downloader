const mainEl       = document.getElementById('main');
const notChapter   = document.getElementById('not-chapter');
const chapterInfo  = document.getElementById('chapter-info');
const imgCount     = document.getElementById('img-count');
const folderPathEl = document.getElementById('folder-path');
const chooseFolderBtn = document.getElementById('choose-folder');
const subfolderInput  = document.getElementById('subfolder');
const dlBtn        = document.getElementById('dl-btn');
const progressEl   = document.getElementById('progress');
const barWrap      = document.getElementById('bar-wrap');
const bar          = document.getElementById('bar');
const errorEl      = document.getElementById('error');

let currentTab  = null;
let images      = [];
let dirHandle   = null;

// ── Init ───────────────────────────────────────────────────────────────────────

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url?.includes('komiic.com/comic') || !tab.url.includes('/chapter/')) return;
  currentTab = tab;

  try {
    const resp = await chrome.tabs.sendMessage(tab.id, { type: 'GET_IMAGES' });
    images = resp.images ?? [];
    const ch = resp.chapter;

    mainEl.style.display     = 'block';
    notChapter.style.display = 'none';
    imgCount.textContent     = images.length;
    chapterInfo.textContent  = `Comic ${ch.comicId} · Chapter ${ch.chapterId}`;
    subfolderInput.value     = `comic_${ch.comicId}_ch${ch.chapterId}`;

    if (!images.length) {
      errorEl.textContent = '找不到圖片，請等頁面完全載入後再試。';
    }
  } catch {
    mainEl.style.display     = 'block';
    notChapter.style.display = 'none';
    errorEl.textContent      = '無法讀取頁面，請確認頁面已完全載入後重試。';
  }
}

// ── Folder picker ──────────────────────────────────────────────────────────────

chooseFolderBtn.addEventListener('click', async () => {
  try {
    dirHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
    folderPathEl.textContent = dirHandle.name;
    if (images.length) dlBtn.disabled = false;
  } catch {
    // user cancelled
  }
});

// ── Download ───────────────────────────────────────────────────────────────────

dlBtn.addEventListener('click', async () => {
  if (!dirHandle || !images.length || !currentTab) return;

  dlBtn.disabled         = true;
  barWrap.style.display  = 'block';
  progressEl.textContent = '準備中…';
  errorEl.textContent    = '';

  // Get or create subfolder
  const subfolder = subfolderInput.value.trim() || 'komiic_download';
  const subDir    = await dirHandle.getDirectoryHandle(subfolder, { create: true });

  let done = 0;
  for (const { index, blobUrl } of images) {
    try {
      // Ask content script to fetch the blob and return raw bytes
      const result = await chrome.tabs.sendMessage(currentTab.id, {
        type: 'FETCH_IMAGE',
        blobUrl,
      });

      if (result.error) throw new Error(result.error);

      const filename   = String(index).padStart(3, '0') + '.' + result.ext;
      const fileHandle = await subDir.getFileHandle(filename, { create: true });
      const writable   = await fileHandle.createWritable();
      await writable.write(new Uint8Array(result.data));
      await writable.close();

      done++;
      const pct = Math.round((done / images.length) * 100);
      bar.style.width        = pct + '%';
      progressEl.textContent = `${done} / ${images.length} 張完成`;
    } catch (e) {
      console.warn(`[komiic] page ${index} failed:`, e);
    }
  }

  progressEl.textContent = `✅ 完成！共 ${done} 張 → ${dirHandle.name}/${subfolder}`;
  dlBtn.disabled = false;
});

init();
