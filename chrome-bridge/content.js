if (!window.__twinpilotBridgeLoaded) {
  window.__twinpilotBridgeLoaded = true;

  let watchTimer = null;
  let statusTimer = null;
  let lastStatusKey = '';
  let autoWatchActive = false;
  let watchBaselineSig = '';
  let watchPendingSig = '';
  let watchStableTicks = 0;
  let watchSawGenerating = false;
  let watchStartedAt = 0;

  function isVisible(el) {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  const NAV_SKIP_RE =
    /^(about gemini|for business|subscriptions?|settings|sign in|get app|upload|add from drive|more uploads|dictate|chat|task)$/i;

  function findSwitcher() {
    const direct = document.querySelector(
      '[data-test-id*="model-switcher" i], [data-test-id*="bard-mode" i] button, bard-mode-switcher button, bard-mode-switcher [role="button"], .model-switcher-button, button[aria-label*="Switch model" i], button[aria-label*="Choose model" i], button[aria-label*="model" i]',
    );
    if (direct && isVisible(direct)) return direct;
    const btns = Array.from(document.querySelectorAll('button, [role="button"]')).filter(isVisible);
    return (
      btns.find((el) => {
        if (el.closest('bard-sidenav, nav')) return false;
        const txt = (el.innerText || '').replace(/\s+/g, ' ').trim();
        const aria = (el.getAttribute('aria-label') || '').trim();
        if (NAV_SKIP_RE.test(txt) || NAV_SKIP_RE.test(aria)) return false;
        return /\b(helium|neon|hydrogen|carbon|gemini\s+\d|thinking|fast|pro)\b/i.test(
          `${txt} ${aria}`,
        );
      }) || null
    );
  }

  function findThinkingBtn() {
    const direct = document.querySelector(
      'button[aria-label*="thinking" i], [data-test-id*="thinking" i] button, [data-test-id*="thinking" i], button[aria-label*="reasoning" i], button[aria-label*="effort" i]',
    );
    if (direct && isVisible(direct) && !direct.closest('bard-sidenav, nav')) return direct;
    return null;
  }

  async function closeMenus() {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    document.body.click();
    await new Promise((r) => setTimeout(r, 100));
  }

  function findBestMatch(els, terms) {
    for (const term of terms) {
      const exact = els.find((el) => {
        const line =
          (el.innerText || el.textContent || '')
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean)[0] || '';
        const low = line.toLowerCase();
        return low === term || low.replace(/^gemini\s+/i, '') === term;
      });
      if (exact) return { el: exact, term };
    }
    for (const term of terms) {
      const partial = els.find((el) => {
        const txt = (el.innerText || el.textContent || '').toLowerCase();
        return txt.length > 0 && txt.length < 160 && txt.includes(term);
      });
      if (partial) return { el: partial, term };
    }
    return null;
  }

  function probeStatus() {
    const emptyBody = !document.body || document.body.childElementCount === 0;
    const composer = document.querySelector(
      'rich-textarea [contenteditable="true"], div[contenteditable="true"][role="textbox"], textarea[aria-label*="prompt" i], textarea[placeholder*="Ask Gemini" i]',
    );
    const signInBtn = Array.from(document.querySelectorAll('a, button')).find((el) => {
      const label = (el.textContent || el.getAttribute('aria-label') || '').trim();
      const href = (el.getAttribute('href') || '').toLowerCase();
      return /^sign in$/i.test(label) || href.includes('accounts.google.com/servicelogin');
    });
    const stopBtn = document.querySelector('button[aria-label*="Stop" i], button[mattooltip*="Stop" i]');
    const modelBtn = findSwitcher();
    const modelLabel = modelBtn
      ? (modelBtn.innerText || modelBtn.getAttribute('aria-label') || '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 48)
      : null;
    const thinkBtn = findThinkingBtn();
    const thinkingLabel = thinkBtn
      ? (thinkBtn.innerText || thinkBtn.getAttribute('aria-label') || '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 48)
      : null;
    const acctEl = document.querySelector(
      'a[aria-label*="Google Account" i], button[aria-label*="Google Account" i], [aria-label*="Google Account:" i], img[alt*="Google Account" i]',
    );
    const acctLabel = acctEl
      ? acctEl.getAttribute('aria-label') || acctEl.getAttribute('title') || acctEl.getAttribute('alt') || ''
      : '';
    const emailMatch = acctLabel.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
    const detectedEmail = emailMatch ? emailMatch[0].toLowerCase() : null;
    const bannerEl = document.querySelector(
      '[role="alert"], .quota-banner, .limit-banner, .snackbar-container, mat-snack-bar-container',
    );
    const bannerText = bannerEl ? (bannerEl.innerText || '').trim().slice(0, 400) : '';

    return {
      ok: true,
      hasComposer: Boolean(composer),
      hasSignIn: Boolean(signInBtn),
      generating: Boolean(stopBtn),
      modelLabel,
      thinkingLabel,
      acctLabel,
      detectedEmail,
      bannerText,
      url: location.href,
      emptyBody,
    };
  }

  function nodeToMarkdown(node) {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent || '';
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const tag = node.tagName.toLowerCase();
    if (tag === 'script' || tag === 'style' || tag === 'svg' || tag === 'button') return '';
    if (tag === 'pre') {
      const codeEl = node.querySelector('code');
      const rawCode = codeEl ? codeEl.textContent : node.textContent;
      let lang = '';
      const m = codeEl?.className?.match(/language-([a-zA-Z0-9_+#-]+)/);
      if (m) lang = m[1];
      return `\n\`\`\`${lang}\n${(rawCode || '').replace(/\n+$/, '')}\n\`\`\`\n`;
    }
    if (tag === 'code') {
      if (node.closest('pre')) return node.textContent || '';
      return `\`${node.textContent || ''}\``;
    }
    if (/^h[1-6]$/.test(tag)) {
      return `\n${'#'.repeat(Number(tag[1]))} ${Array.from(node.childNodes).map(nodeToMarkdown).join('').trim()}\n`;
    }
    if (tag === 'li') {
      const prefix = node.parentElement?.tagName.toLowerCase() === 'ol' ? '1. ' : '- ';
      return `${prefix}${Array.from(node.childNodes).map(nodeToMarkdown).join('').trim()}\n`;
    }
    if (tag === 'p' || tag === 'div' || tag === 'section') {
      const inner = Array.from(node.childNodes).map(nodeToMarkdown).join('');
      return inner.endsWith('\n') ? inner : `${inner}\n`;
    }
    if (tag === 'br') return '\n';
    if (tag === 'strong' || tag === 'b') {
      return `**${Array.from(node.childNodes).map(nodeToMarkdown).join('')}**`;
    }
    return Array.from(node.childNodes).map(nodeToMarkdown).join('');
  }

  function captureLatest() {
    const selectors = [
      'model-response message-content',
      'model-response .markdown',
      '.response-container-content .markdown',
      'message-content .markdown',
      '[data-test-id="model-response"]',
    ];
    let nodes = [];
    for (const sel of selectors) {
      const found = Array.from(document.querySelectorAll(sel));
      if (found.length > 0) {
        nodes = found;
        break;
      }
    }
    if (!nodes.length) {
      return { ok: false, markdown: '', message: 'No Gemini response found yet.' };
    }
    const latest = nodes[nodes.length - 1];
    const markdown = nodeToMarkdown(latest).replace(/\n{3,}/g, '\n\n').trim();
    const modelBtn = findSwitcher();
    const model = modelBtn ? (modelBtn.innerText || '').trim().split('\n')[0] : null;
    const status = probeStatus();
    return {
      ok: Boolean(markdown),
      markdown,
      model,
      detectedEmail: status.detectedEmail,
      message: markdown ? 'Captured latest Gemini response.' : 'Empty response.',
    };
  }

  function stopAutoWatch() {
    autoWatchActive = false;
    if (watchTimer) {
      clearTimeout(watchTimer);
      watchTimer = null;
    }
  }

  function startAutoWatch(baselineSig) {
    stopAutoWatch();
    autoWatchActive = true;
    watchBaselineSig = baselineSig || '';
    watchPendingSig = '';
    watchStableTicks = 0;
    watchSawGenerating = false;
    watchStartedAt = Date.now();
    scheduleWatchTick(1200);
  }

  function scheduleWatchTick(delayMs) {
    if (!autoWatchActive) return;
    if (watchTimer) clearTimeout(watchTimer);
    watchTimer = setTimeout(runWatchTick, delayMs);
  }

  function runWatchTick() {
    if (!autoWatchActive) return;
    if (Date.now() - watchStartedAt > 180_000) {
      stopAutoWatch();
      return;
    }
    const status = probeStatus();
    if (status.generating) {
      watchSawGenerating = true;
      watchPendingSig = '';
      watchStableTicks = 0;
      pushStatusIfChanged(status);
      scheduleWatchTick(1200);
      return;
    }
    const cap = captureLatest();
    if (!cap.ok || !cap.markdown) {
      scheduleWatchTick(1200);
      return;
    }
    const sig = `${cap.markdown.length}:${cap.markdown.slice(-120)}`;
    if (!watchSawGenerating && sig === watchBaselineSig) {
      scheduleWatchTick(1200);
      return;
    }
    if (sig === watchPendingSig) {
      watchStableTicks += 1;
    } else {
      watchPendingSig = sig;
      watchStableTicks = 1;
    }
    if (watchStableTicks >= 2) {
      stopAutoWatch();
      try {
        chrome.runtime.sendMessage({
          type: 'captured_from_tab',
          markdown: cap.markdown,
          model: cap.model || null,
          detectedEmail: cap.detectedEmail || null,
        });
      } catch {
        // ignore if extension context reloaded
      }
      pushStatusIfChanged(status, true);
      return;
    }
    scheduleWatchTick(1200);
  }

  async function injectPrompt(text, autoSubmit) {
    const composer = document.querySelector(
      'rich-textarea div[contenteditable="true"], div[contenteditable="true"][role="textbox"], div[contenteditable="true"], textarea',
    );
    if (!composer) {
      return { ok: false, message: 'Gemini composer not found. Sign in to Gemini in this tab first.' };
    }
    const baseline = autoSubmit ? captureLatest() : null;
    const baselineSig =
      baseline && baseline.ok && baseline.markdown
        ? `${baseline.markdown.length}:${baseline.markdown.slice(-120)}`
        : '';

    composer.focus();
    if (composer.tagName === 'TEXTAREA') {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
      if (setter) setter.call(composer, text);
      else composer.value = text;
      composer.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      document.execCommand('selectAll', false, null);
      if (!document.execCommand('insertText', false, text)) {
        composer.textContent = text;
        composer.dispatchEvent(
          new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }),
        );
      }
    }
    if (!autoSubmit) {
      return { ok: true, submitted: false, message: 'Inserted into Gemini tab.' };
    }
    await new Promise((r) => setTimeout(r, 180));
    const sendBtn = document.querySelector(
      'button[aria-label*="Send" i], button.send-button, button[mattooltip*="Send" i]',
    );
    if (sendBtn && !sendBtn.disabled) {
      sendBtn.click();
      startAutoWatch(baselineSig);
      return { ok: true, submitted: true, message: 'Sent to Gemini tab.' };
    }
    return { ok: true, submitted: false, message: 'Inserted prompt — press Send manually in Gemini.' };
  }

  async function discoverModels() {
    const menuItems = [];
    const thinkingItems = [];
    const switcher = findSwitcher();
    if (switcher) {
      switcher.click();
      await new Promise((r) => setTimeout(r, 320));
      const overlay = document.querySelector('.cdk-overlay-container') || document.body;
      const nodes = Array.from(
        overlay.querySelectorAll(
          '[role="menuitem"], [role="menuitemradio"], [role="option"], mat-option, [role="radio"], [role="tab"], .cdk-overlay-pane button',
        ),
      ).filter(isVisible);
      for (const el of nodes) {
        const lines = (el.innerText || el.textContent || '')
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean);
        if (!lines.length) continue;
        menuItems.push({ title: lines[0], subtitle: lines[1] || '' });
      }
      await closeMenus();
    }

    const inlineLevelEls = Array.from(
      document.querySelectorAll('button, [role="radio"], [role="tab"], [role="option"]'),
    ).filter(isVisible);
    for (const el of inlineLevelEls) {
      if (el.closest('bard-sidenav, nav')) continue;
      const txt = (el.innerText || '').replace(/\s+/g, ' ').trim();
      if (/^(off|none|minimal|min|low|medium|balanced|high|xhigh|extra\s*high|max|dynamic)$/i.test(txt)) {
        thinkingItems.push(txt);
      }
    }

    const thinkBtn = findThinkingBtn();
    if (thinkBtn && thinkBtn !== switcher) {
      thinkBtn.click();
      await new Promise((r) => setTimeout(r, 260));
      const overlay = document.querySelector('.cdk-overlay-container') || document.body;
      const nodes = Array.from(
        overlay.querySelectorAll(
          '[role="menuitem"], [role="menuitemradio"], [role="option"], mat-option, [role="radio"], [role="tab"], .cdk-overlay-pane button',
        ),
      ).filter(isVisible);
      for (const el of nodes) {
        const line =
          (el.innerText || el.textContent || '')
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean)[0] || '';
        if (line) thinkingItems.push(line);
      }
      await closeMenus();
    }

    return { ok: true, menuItems, thinkingItems };
  }

  async function selectModel(params) {
    const rawLabel = typeof params === 'string' ? params : params?.modelLabel || '';
    const wantList =
      Array.isArray(params?.modelCandidates) && params.modelCandidates.length > 0
        ? params.modelCandidates.map((s) => String(s).toLowerCase())
        : [String(rawLabel).toLowerCase()].filter(Boolean);
    const wantLevels = Array.isArray(params?.levelCandidates)
      ? params.levelCandidates.map((s) => String(s).toLowerCase())
      : [];

    const switcher = findSwitcher();
    if (!switcher) {
      return { ok: false, message: 'Model picker not visible in tab. Sign in to Gemini first.' };
    }
    switcher.click();
    await new Promise((r) => setTimeout(r, 260));
    const overlay = document.querySelector('.cdk-overlay-container') || document.body;
    const items = Array.from(
      overlay.querySelectorAll(
        '[role="menuitem"], [role="menuitemradio"], [role="option"], mat-option, [role="radio"], [role="tab"], .cdk-overlay-pane button, button',
      ),
    ).filter(isVisible);

    const modelMatch = findBestMatch(items, wantList);
    let activeModel = null;
    let matchedTerm = '';
    if (modelMatch) {
      matchedTerm = modelMatch.term;
      activeModel = (modelMatch.el.innerText || '').trim().split('\n')[0];
      modelMatch.el.click();
      await new Promise((r) => setTimeout(r, 200));
    } else {
      await closeMenus();
      return { ok: false, message: `Model "${rawLabel || wantList[0] || ''}" not found in tab.` };
    }

    let activeThinkingLevel = null;
    if (wantLevels.length > 0) {
      const afterOverlay = document.querySelector('.cdk-overlay-container');
      const afterItems = afterOverlay
        ? Array.from(
            afterOverlay.querySelectorAll(
              '[role="menuitem"], [role="menuitemradio"], [role="option"], mat-option, [role="radio"], [role="tab"], button',
            ),
          ).filter(isVisible)
        : [];
      let levelMatch = findBestMatch(afterItems, wantLevels);
      if (!levelMatch) {
        const inlineControls = Array.from(
          document.querySelectorAll('button, [role="radio"], [role="tab"]'),
        ).filter((el) => {
          if (!isVisible(el) || el.closest('bard-sidenav, nav')) return false;
          const line = (el.innerText || '').trim().toLowerCase();
          return /^(off|none|minimal|min|low|medium|balanced|high|xhigh|extra\s*high|max|dynamic)$/.test(
            line,
          );
        });
        levelMatch = findBestMatch(inlineControls, wantLevels);
      }
      if (!levelMatch) {
        const thinkBtn = findThinkingBtn();
        if (thinkBtn && thinkBtn !== switcher) {
          thinkBtn.click();
          await new Promise((r) => setTimeout(r, 220));
          const tOverlay = document.querySelector('.cdk-overlay-container') || document.body;
          const tItems = Array.from(
            tOverlay.querySelectorAll(
              '[role="menuitem"], [role="menuitemradio"], [role="option"], mat-option, [role="radio"], [role="tab"], .cdk-overlay-pane button',
            ),
          ).filter(isVisible);
          levelMatch = findBestMatch(tItems, wantLevels);
        }
      }
      if (levelMatch) {
        activeThinkingLevel = (levelMatch.el.innerText || '').trim().split('\n')[0];
        levelMatch.el.click();
        await new Promise((r) => setTimeout(r, 140));
      }
    }

    await closeMenus();
    pushStatusIfChanged(probeStatus(), true);
    return {
      ok: true,
      message: activeThinkingLevel
        ? `Switched Gemini model (${matchedTerm}) and thinking level (${activeThinkingLevel}).`
        : `Switched Gemini model (${matchedTerm}).`,
      activeModel,
      activeThinkingLevel,
    };
  }

  function newChat() {
    const newBtn = Array.from(document.querySelectorAll('a, button')).find((el) => {
      if (!isVisible(el)) return false;
      const aria = (el.getAttribute('aria-label') || '').trim();
      const txt = (el.innerText || '').trim();
      return /^new chat$/i.test(aria) || /^new chat$/i.test(txt);
    });
    if (newBtn) {
      newBtn.click();
      return { ok: true, message: 'Started new Gemini chat.' };
    }
    location.href = 'https://gemini.google.com/app';
    return { ok: true, message: 'Navigating to new Gemini chat.' };
  }

  function pushStatusIfChanged(status, force = false) {
    const key = [
      status.hasComposer ? 1 : 0,
      status.hasSignIn ? 1 : 0,
      status.generating ? 1 : 0,
      status.modelLabel || '',
      status.thinkingLabel || '',
      status.detectedEmail || '',
      status.bannerText ? status.bannerText.slice(0, 60) : '',
    ].join('|');
    if (!force && key === lastStatusKey) return;
    lastStatusKey = key;
    try {
      chrome.runtime.sendMessage({ type: 'gemini_status', status });
    } catch {
      // ignore if extension context invalidated
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type !== 'twinpilot_rpc') return false;
    (async () => {
      if (msg.method === 'getStatus') {
        sendResponse(probeStatus());
      } else if (msg.method === 'discoverModels') {
        sendResponse(await discoverModels());
      } else if (msg.method === 'injectPrompt') {
        sendResponse(await injectPrompt(msg.params.text, msg.params.autoSubmit));
      } else if (msg.method === 'selectModel') {
        sendResponse(await selectModel(msg.params));
      } else if (msg.method === 'captureLatest') {
        sendResponse(captureLatest());
      } else if (msg.method === 'newChat') {
        sendResponse(newChat());
      } else {
        sendResponse({ ok: false, message: 'Unknown RPC method' });
      }
    })();
    return true;
  });

  // Subtle floating action button to push the latest response straight to TwinPilot
  if (!document.getElementById('twinpilot-send-btn')) {
    const btn = document.createElement('button');
    btn.id = 'twinpilot-send-btn';
    btn.textContent = 'Send to TwinPilot';
    btn.style.cssText =
      'position:fixed;bottom:16px;right:16px;z-index:9999;background:#171B20;color:#E6E9EE;border:1px solid #262C35;border-radius:6px;padding:6px 10px;font:12px "Segoe UI",sans-serif;cursor:pointer;';
    btn.addEventListener('click', () => {
      const cap = captureLatest();
      if (!cap.ok) {
        btn.textContent = 'No response';
        setTimeout(() => (btn.textContent = 'Send to TwinPilot'), 1500);
        return;
      }
      chrome.runtime.sendMessage({
        type: 'captured_from_tab',
        markdown: cap.markdown,
        model: cap.model,
        detectedEmail: cap.detectedEmail,
      });
      btn.textContent = 'Sent';
      setTimeout(() => (btn.textContent = 'Send to TwinPilot'), 1500);
    });
    document.body.appendChild(btn);
  }

  // Quietly push status changes (sign-in, model switch, generating) back to TwinPilot
  setTimeout(() => pushStatusIfChanged(probeStatus(), true), 800);
  statusTimer = setInterval(() => {
    try {
      pushStatusIfChanged(probeStatus(), false);
    } catch {
      if (statusTimer) clearInterval(statusTimer);
    }
  }, 4000);
}
