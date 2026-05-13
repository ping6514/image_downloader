// 購物車：in-memory Map + chrome.storage.session 雙層
// service worker 重啟時從 storage 還原，F5 不會消失
const cart = new Map();

// 啟動時從 storage 還原；cartReady 供 GET_MEDIA 等待
const cartReady = chrome.storage.session.get('cart').then(data => {
  for (const item of (data.cart || [])) cart.set(item.url, item);
  updateBadges();
}).catch(() => {});

function persist() {
  chrome.storage.session.set({ cart: [...cart.values()] }).catch(() => {});
}

function updateBadges() {
  const text = cart.size > 0 ? String(cart.size) : '';
  chrome.tabs.query({ url: ['https://x.com/*', 'https://twitter.com/*'] }, (tabs) => {
    for (const tab of tabs) {
      chrome.action.setBadgeText({ text, tabId: tab.id }).catch(() => {});
      if (cart.size > 0) {
        chrome.action.setBadgeBackgroundColor({ color: '#1d9bf0', tabId: tab.id }).catch(() => {});
      }
    }
  });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'ADD_MEDIA') {
    for (const item of msg.items) {
      if (!cart.has(item.url)) cart.set(item.url, item);
    }
    persist();
    updateBadges();
  }

  if (msg.type === 'REMOVE_MEDIA') {
    cart.delete(msg.url);
    persist();
    updateBadges();
  }

  if (msg.type === 'REMOVE_TWEET') {
    for (const [url, item] of cart) {
      if (item.tweetId === msg.tweetId) cart.delete(url);
    }
    persist();
    updateBadges();
  }

  if (msg.type === 'CLEAR_MEDIA') {
    cart.clear();
    persist();
    updateBadges();
    chrome.tabs.query({ url: ['https://x.com/*', 'https://twitter.com/*'] }, (tabs) => {
      for (const tab of tabs) {
        chrome.tabs.sendMessage(tab.id, { type: 'CART_CLEARED' }).catch(() => {});
      }
    });
  }

  if (msg.type === 'GET_MEDIA') {
    cartReady.then(() => {
      chrome.runtime.sendMessage({ type: 'MEDIA_LIST', items: [...cart.values()] });
    });
  }

  if (msg.type === 'GET_CART_URLS') {
    cartReady.then(() => {
      sendResponse({ urls: [...cart.keys()] });
    });
    return true;
  }

  if (msg.type === 'GET_TWEET_MEDIA') {
    cartReady.then(() => {
      const items = [...cart.values()].filter(item => item.tweetId === msg.tweetId);
      sendResponse({ items });
    });
    return true;
  }

  if (msg.type === 'DOWNLOAD_ALL') {
    downloadAll(msg.items, msg.folder);
  }
});

async function downloadAll(items, folder) {
  for (const item of items) {
    const filename = `${folder}/${item.tweetId}_${item.type}.${item.ext}`;
    await new Promise(resolve => {
      chrome.downloads.download({ url: item.url, filename, conflictAction: 'uniquify' }, () => resolve());
    });
    await sleep(200);
  }
  chrome.runtime.sendMessage({ type: 'DOWNLOAD_DONE' }).catch(() => {});
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// 分頁載入完成後補上 badge（F5 重整後恢復數字）
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'complete' && tab.url?.match(/https?:\/\/(x|twitter)\.com/)) {
    cartReady.then(() => {
      const text = cart.size > 0 ? String(cart.size) : '';
      chrome.action.setBadgeText({ text, tabId }).catch(() => {});
      if (cart.size > 0) {
        chrome.action.setBadgeBackgroundColor({ color: '#1d9bf0', tabId }).catch(() => {});
      }
    });
  }
});
