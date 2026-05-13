// Runs on komiic.com chapter pages

function getImages() {
  const imgs = document.querySelectorAll('img.comicImage');
  return Array.from(imgs)
    .filter(img => img.src.startsWith('blob:'))
    .map((img, i) => ({ index: i + 1, blobUrl: img.src }));
}

function getChapterInfo() {
  const match = location.pathname.match(/\/comic\/(\d+)\/chapter\/(\d+)/);
  return {
    comicId:   match?.[1] ?? 'unknown',
    chapterId: match?.[2] ?? 'unknown',
  };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === 'GET_IMAGES') {
    sendResponse({ images: getImages(), chapter: getChapterInfo() });
    return true;
  }

  // Popup asks for one image's binary data at a time
  if (msg.type === 'FETCH_IMAGE') {
    fetch(msg.blobUrl)
      .then(r => r.blob())
      .then(blob => {
        const ext = blob.type.includes('png') ? 'png' : 'jpg';
        return blob.arrayBuffer().then(buf => ({
          ext,
          data: Array.from(new Uint8Array(buf)), // serialisable for sendMessage
        }));
      })
      .then(sendResponse)
      .catch(e => sendResponse({ error: e.message }));
    return true;
  }
});
