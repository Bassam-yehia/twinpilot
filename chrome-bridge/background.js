const DEFAULT_PORT = 47821;
const RECONNECT_ALARM = 'twinpilot-reconnect';

let socket = null;
let reconnectTimer = null;
let pingTimer = null;
let connected = false;
let retriedBundledAuth = false;
let lastTabUrl = '';
let lastDetectedEmail = null;

async function loadBundledConfig() {
  try {
    const res = await fetch(chrome.runtime.getURL('bridge-config.json'), { cache: 'no-store' });
    if (!res.ok) return { port: DEFAULT_PORT, token: '', hasBundled: false };
    const data = await res.json();
    return {
      port: Number(data?.port) || DEFAULT_PORT,
      token: typeof data?.token === 'string' ? data.token.trim() : '',
      hasBundled: Boolean(typeof data?.token === 'string' && data.token.trim()),
    };
  } catch {
    return { port: DEFAULT_PORT, token: '', hasBundled: false };
  }
}

async function getConfig(forceBundled = false) {
  if (forceBundled) {
    const bundled = await loadBundledConfig();
    if (bundled.token) {
      await chrome.storage.local.set({ port: bundled.port, token: bundled.token });
      return bundled;
    }
  }
  const stored = await chrome.storage.local.get({ port: DEFAULT_PORT, token: '' });
  const storedToken = typeof stored.token === 'string' ? stored.token.trim() : '';
  if (storedToken) {
    return {
      port: Number(stored.port) || DEFAULT_PORT,
      token: storedToken,
      hasBundled: false,
    };
  }
  const bundled = await loadBundledConfig();
  return {
    port: bundled.port || Number(stored.port) || DEFAULT_PORT,
    token: bundled.token || '',
    hasBundled: bundled.hasBundled,
  };
}

function stopKeepalive() {
  if (pingTimer) {
    clearInterval(pingTimer);
    pingTimer = null;
  }
}

function startKeepalive() {
  stopKeepalive();
  pingTimer = setInterval(() => {
    if (socket && socket.readyState === WebSocket.OPEN) {
      try {
        socket.send(JSON.stringify({ type: 'ping', ts: Date.now() }));
      } catch {
        // ignore send errors; onclose will reconnect
      }
    }
  }, 20_000);
}

async function findGeminiTab() {
  const tabs = await chrome.tabs.query({ url: 'https://gemini.google.com/*' });
  if (!tabs || tabs.length === 0) return null;
  const activeFocused = tabs.find((t) => t.active && t.highlighted);
  if (activeFocused) return activeFocused;
  const activeAny = tabs.find((t) => t.active);
  if (activeAny) return activeAny;
  const sorted = [...tabs].sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
  return sorted[0] || tabs[0];
}

async function sendTabRpc(tabId, method, params) {
  try {
    return await chrome.tabs.sendMessage(tabId, { type: 'twinpilot_rpc', method, params });
  } catch {
    // Content script may not be injected on a tab that was open before installing/reloading.
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ['content.js'],
      });
      await new Promise((r) => setTimeout(r, 250));
      return await chrome.tabs.sendMessage(tabId, { type: 'twinpilot_rpc', method, params });
    } catch (err) {
      return {
        ok: false,
        message: String(err && err.message ? err.message : err),
      };
    }
  }
}

async function pushCurrentTabStatus() {
  if (!socket || socket.readyState !== WebSocket.OPEN) return;
  const target = await findGeminiTab();
  if (!target || !target.id) {
    lastTabUrl = '';
    socket.send(
      JSON.stringify({
        type: 'geminiStatus',
        hasTab: false,
        url: '',
      }),
    );
    return;
  }
  lastTabUrl = target.url || '';
  const probe = await sendTabRpc(target.id, 'getStatus', {});
  if (probe && probe.ok && socket && socket.readyState === WebSocket.OPEN) {
    if (probe.detectedEmail) lastDetectedEmail = probe.detectedEmail;
    socket.send(
      JSON.stringify({
        type: 'geminiStatus',
        hasTab: true,
        ...probe,
      }),
    );
  }
}

async function connect(forceBundled = false) {
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
    return;
  }
  const { port, token } = await getConfig(forceBundled);
  if (!token) {
    connected = false;
    scheduleReconnect(5000);
    return;
  }
  try {
    socket = new WebSocket(`ws://127.0.0.1:${port}`);
  } catch {
    scheduleReconnect();
    return;
  }

  socket.onopen = async () => {
    const target = await findGeminiTab();
    lastTabUrl = target?.url || '';
    socket.send(JSON.stringify({ type: 'hello', token, url: lastTabUrl }));
  };

  socket.onmessage = async (event) => {
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }
    if (msg.type === 'welcome') {
      connected = true;
      retriedBundledAuth = false;
      startKeepalive();
      void pushCurrentTabStatus();
      return;
    }
    if (msg.type === 'rpc') {
      const payload = await handleRpc(msg.method, msg.params || {});
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'response', id: msg.id, payload }));
      }
    }
  };

  socket.onclose = (ev) => {
    connected = false;
    stopKeepalive();
    socket = null;
    if ((ev.code === 4003 || ev.code === 4004) && !retriedBundledAuth) {
      retriedBundledAuth = true;
      void connect(true);
      return;
    }
    scheduleReconnect();
  };

  socket.onerror = () => {
    connected = false;
  };
}

function scheduleReconnect(delayMs = 3000) {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void connect(false);
  }, delayMs);
}

async function handleRpc(method, params) {
  const target = await findGeminiTab();
  if (!target || !target.id) {
    if (method === 'getStatus') {
      return {
        ok: true,
        hasTab: false,
        state: 'disconnected',
        url: '',
        detail: 'Open https://gemini.google.com/app in Chrome or Edge.',
      };
    }
    return { ok: false, message: 'Open https://gemini.google.com/app in Chrome or Edge first.' };
  }
  lastTabUrl = target.url || '';
  return sendTabRpc(target.id, method, params);
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === 'get_state') {
    void (async () => {
      const cfg = await getConfig(false);
      const bundled = await loadBundledConfig();
      const target = await findGeminiTab();
      sendResponse({
        connected,
        port: cfg.port,
        hasBundledConfig: bundled.hasBundled,
        tabUrl: target?.url || lastTabUrl || '',
        detectedEmail: lastDetectedEmail,
      });
    })();
    return true;
  }
  if (msg.type === 'save_config') {
    const port = Number(msg.port) || DEFAULT_PORT;
    const token = typeof msg.token === 'string' ? msg.token.trim() : '';
    chrome.storage.local.set({ port, token }, () => {
      retriedBundledAuth = false;
      if (socket) socket.close();
      socket = null;
      void connect(false);
      sendResponse({ ok: true });
    });
    return true;
  }
  if (msg.type === 'reset_to_bundled') {
    void (async () => {
      await chrome.storage.local.remove(['port', 'token']);
      retriedBundledAuth = false;
      if (socket) socket.close();
      socket = null;
      await connect(true);
      sendResponse({ ok: true });
    })();
    return true;
  }
  if (msg.type === 'gemini_status') {
    if (msg.status?.detectedEmail) {
      lastDetectedEmail = msg.status.detectedEmail;
    }
    if (msg.status?.url) {
      lastTabUrl = msg.status.url;
    }
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(
        JSON.stringify({
          type: 'geminiStatus',
          hasTab: true,
          ...msg.status,
        }),
      );
    }
    sendResponse({ ok: true });
    return true;
  }
  if (msg.type === 'captured_from_tab' && socket && socket.readyState === WebSocket.OPEN) {
    socket.send(
      JSON.stringify({
        type: 'responseCaptured',
        markdown: msg.markdown,
        model: msg.model || null,
        detectedEmail: msg.detectedEmail || lastDetectedEmail || null,
      }),
    );
    sendResponse({ ok: true });
    return true;
  }
  return false;
});

function ensureAlarm() {
  try {
    chrome.alarms.create(RECONNECT_ALARM, { periodInMinutes: 1 });
  } catch {
    // ignore if alarms API unavailable
  }
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === RECONNECT_ALARM) {
    void connect(false);
  }
});

chrome.runtime.onInstalled.addListener(() => {
  ensureAlarm();
  void connect(true);
});

chrome.runtime.onStartup.addListener(() => {
  ensureAlarm();
  void connect(false);
});

chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  const url = changeInfo.url || tab.url || '';
  if (url.includes('gemini.google.com') && (changeInfo.status === 'complete' || changeInfo.url)) {
    if (!connected) {
      void connect(false);
    } else {
      setTimeout(() => void pushCurrentTabStatus(), 600);
    }
  }
});

chrome.tabs.onRemoved.addListener(() => {
  if (connected) {
    setTimeout(() => void pushCurrentTabStatus(), 300);
  }
});

ensureAlarm();
void connect(false);
