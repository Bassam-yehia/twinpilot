const portInput = document.getElementById('port');
const tokenInput = document.getElementById('token');
const statusEl = document.getElementById('status');
const metaEl = document.getElementById('meta');
const saveBtn = document.getElementById('save');
const resetBtn = document.getElementById('reset');

chrome.storage.local.get({ port: 47821, token: '' }, (data) => {
  portInput.value = data.port;
  tokenInput.value = data.token;
});

function refreshStatus() {
  chrome.runtime.sendMessage({ type: 'get_state' }, (res) => {
    if (!res) {
      statusEl.textContent = 'Waiting for TwinPilot desktop app';
      statusEl.className = 'status';
      return;
    }
    if (res.port) portInput.value = res.port;
    if (res.connected) {
      statusEl.textContent = res.detectedEmail
        ? `Connected (${res.detectedEmail})`
        : 'Connected to TwinPilot';
      statusEl.className = 'status ok';
      metaEl.textContent = res.tabUrl
        ? 'Gemini tab ready — prompts and replies sync automatically.'
        : 'Open gemini.google.com/app in a tab to start.';
    } else {
      statusEl.textContent = 'Waiting for TwinPilot desktop app';
      statusEl.className = 'status';
      metaEl.textContent = res.hasBundledConfig
        ? 'Auto-paired with TwinPilot (manual override optional)'
        : 'Load the TwinPilot user-data chrome-bridge folder for auto-pairing.';
    }
  });
}

saveBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage(
    {
      type: 'save_config',
      port: Number(portInput.value) || 47821,
      token: tokenInput.value.trim(),
    },
    () => {
      setTimeout(refreshStatus, 600);
    },
  );
});

resetBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'reset_to_bundled' }, () => {
    tokenInput.value = '';
    setTimeout(refreshStatus, 600);
  });
});

refreshStatus();
