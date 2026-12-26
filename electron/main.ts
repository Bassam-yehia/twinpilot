import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  screen,
  shell,
  Tray,
} from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import type {
  AccountRoutingConfig,
  AgyEffort,
  AgyMode,
  AppSettings,
  BoundsRect,
  BriefTurnSummary,
  CapabilitiesInspectQuery,
  ChatAttachment,
  ChatSessionRecord,
  GeminiAccountProfile,
  GeminiEffort,
  GeminiStatus,
  ParsedFileBlock,
  UnifiedAuthState,
  WorkflowCombo,
} from '../shared/types';
import {
  buildGeminiModelsFromAgy,
  resolveUnifiedPlannerSlug,
} from '../shared/modelCatalog';
import { AgyService } from './services/agyService';
import {
  normalizeGeminiRoleModel,
  pickNextAvailableAccount,
  resolveGeminiAccountForModel,
} from './services/accountManager';
import { selectAutomaticContext } from './services/autoContextService';
import {
  cleanupOldAttachments,
  formatAttachmentsForPrompt,
  ingestAttachmentPaths,
} from './services/attachmentService';
import {
  buildCapabilitiesManifestForPrompt,
  inspectCapabilitiesDetail,
  scanAntigravityCapabilities,
} from './services/capabilitiesService';
import { ChatHistoryStore } from './services/chatHistoryStore';
import { ChromeBridgeServer, syncChromeBridgeExtensionDir } from './services/chromeBridgeServer';
import { GeminiCliService } from './services/geminiCliService';
import { GeminiDesktopCompanionService } from './services/geminiDesktopCompanion';
import { GeminiEmbeddedService } from './services/geminiEmbeddedService';
import { GeminiWebSessionService } from './services/geminiWebSessionService';
import { parseGeminiResponse } from './services/handoffParser';
import { LocalRpcServer } from './services/localRpcServer';
import { packPromptForGemini } from './services/orchestrator';
import {
  ProjectBriefService,
  formatBriefForPrompt,
} from './services/projectBriefService';
import { TelemetryStore } from './services/telemetryStore';
import { TerminalService } from './services/terminalService';
import { UnifiedAuthService } from './services/unifiedAuthService';
import {
  SafePatchManager,
  estimateTokens,
  flattenTreePaths,
  getGitSummary,
  invalidateWorkspaceCache,
  previewDirectApply,
  readWorkspaceFiles,
  scanWorkspaceTree,
} from './services/workspaceService';
import {
  isFastConversationalPrompt,
  isLeanStandalonePrompt,
  mentionsAntigravityCapabilities,
} from '../shared/handoffDecision';

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let store: TelemetryStore;
let chatHistory: ChatHistoryStore;
let projectBriefService: ProjectBriefService;
let agyService: AgyService;
let unifiedAuth: UnifiedAuthService | null = null;
let geminiEmbedded: GeminiEmbeddedService | null = null;
let geminiWebService: GeminiWebSessionService | null = null;
let drawerOverlayOpen = false;
let authOverlayOpen = false;
let dialogOverlayOpen = false;
let bridgeServer: ChromeBridgeServer | null = null;
let rpcServer: LocalRpcServer | null = null;
let companionService: GeminiDesktopCompanionService | null = null;
let geminiCliService: GeminiCliService;
let terminalService: TerminalService;
const patchManager = new SafePatchManager();

function syncGeminiOverlay(): void {
  geminiEmbedded?.setOverlayOpen(drawerOverlayOpen || authOverlayOpen || dialogOverlayOpen);
}

function getUnifiedAuthState(): UnifiedAuthState {
  const accts = store.getAccounts();
  return {
    accounts: accts.accounts,
    activeGeminiAccountId: accts.activeAccountId,
    routing: store.getAccountRouting(),
  };
}

function emitAuthStateChanged(): void {
  sendToRenderer('auth:stateChanged', getUnifiedAuthState());
}

function resolveEffectiveGeminiAccountId(model?: string | null): string | null {
  const { accounts, activeAccountId } = store.getAccounts();
  const routing = store.getAccountRouting();
  const autoFailover = store.getSettings().autoFailoverAccount;
  const resolved = resolveGeminiAccountForModel(
    accounts,
    routing,
    model,
    activeAccountId,
    autoFailover,
  );
  return resolved.account?.id ?? activeAccountId ?? null;
}

function applyGeminiAccountForModel(model?: string | null): {
  profile: GeminiAccountProfile | null;
  switched: boolean;
} {
  const { accounts, activeAccountId } = store.getAccounts();
  const routing = store.getAccountRouting();
  const autoFailover = store.getSettings().autoFailoverAccount;
  const resolved = resolveGeminiAccountForModel(
    accounts,
    routing,
    model,
    activeAccountId,
    autoFailover,
  );
  if (!resolved.account) {
    return { profile: null, switched: false };
  }
  const switched = resolved.account.id !== activeAccountId;
  if (switched) {
    store.setActiveAccount(resolved.account.id);
    geminiEmbedded?.switchAccount(resolved.account);
    emitAuthStateChanged();
  }
  return { profile: resolved.account, switched };
}

const startHidden = process.argv.includes('--hidden');

function getLogFilePath(): string {
  const dir = path.join(app.getPath('userData'), 'logs');
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, 'main.log');
}

function logEvent(level: 'INFO' | 'ERROR', message: string): void {
  try {
    const file = getLogFilePath();
    if (fs.existsSync(file) && fs.statSync(file).size > 2 * 1024 * 1024) {
      fs.renameSync(file, `${file}.1`);
    }
    fs.appendFileSync(file, `[${new Date().toISOString()}] [${level}] ${message}\n`, 'utf8');
  } catch {
    // ignore logging failure
  }
}

process.on('uncaughtException', (err) => {
  logEvent('ERROR', `uncaughtException: ${err?.stack || err?.message || String(err)}`);
});

process.on('unhandledRejection', (reason) => {
  logEvent('ERROR', `unhandledRejection: ${reason instanceof Error ? reason.stack || reason.message : String(reason)}`);
});

// Single-instance lock: prevent duplicate tray apps or port conflicts on 47821/47822
const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showMainWindow();
  });
}

function resolveAssetPath(fileName: string): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'assets', fileName);
  }
  return path.resolve(__dirname, '..', 'build', fileName);
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  syncGeminiOverlay();
}

function applyLoginItem(openAtLogin: boolean): void {
  if (!app.isPackaged) return;
  try {
    app.setLoginItemSettings({
      openAtLogin,
      path: process.execPath,
      args: ['--hidden'],
    });
    logEvent('INFO', `Set launchAtLogin=${openAtLogin}`);
  } catch (err) {
    logEvent('ERROR', `setLoginItemSettings failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function rebuildTrayMenu(): void {
  if (!tray) return;
  const s = store.getSettings();
  const menu = Menu.buildFromTemplate([
    {
      label: 'Open TwinPilot',
      click: () => showMainWindow(),
    },
    { type: 'separator' },
    {
      label: 'Start with Windows (in tray)',
      type: 'checkbox',
      checked: s.launchAtLogin,
      click: (item) => {
        store.updateSettings({ launchAtLogin: item.checked });
        applyLoginItem(item.checked);
        rebuildTrayMenu();
      },
    },
    {
      label: 'Keep running in tray when closed',
      type: 'checkbox',
      checked: s.closeToTray,
      click: (item) => {
        store.updateSettings({ closeToTray: item.checked });
        rebuildTrayMenu();
      },
    },
    { type: 'separator' },
    {
      label: 'Quit TwinPilot',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
}

function createSystemTray(): void {
  if (tray) return;
  const trayIconPath = resolveAssetPath('tray.png');
  const icon = fs.existsSync(trayIconPath)
    ? nativeImage.createFromPath(trayIconPath)
    : nativeImage.createEmpty();
  tray = new Tray(icon);
  tray.setToolTip('TwinPilot — Gemini & Antigravity');
  tray.on('click', () => {
    if (mainWindow?.isVisible()) {
      mainWindow.focus();
    } else {
      showMainWindow();
    }
  });
  tray.on('double-click', () => showMainWindow());
  rebuildTrayMenu();
}

function resolveBundledExtensionPath(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'chrome-bridge');
  }
  return path.resolve(__dirname, '..', 'chrome-bridge');
}

function prepareUserExtensionDir(port: number, token: string): string {
  const targetDir = path.join(app.getPath('userData'), 'chrome-bridge');
  try {
    return syncChromeBridgeExtensionDir(resolveBundledExtensionPath(), targetDir, { port, token });
  } catch (err) {
    logEvent('ERROR', `syncChromeBridgeExtensionDir failed: ${err instanceof Error ? err.message : String(err)}`);
    return resolveBundledExtensionPath();
  }
}

function resolveUnifiedGeminiStatusFromHealth(health: {
  status: string;
  models: import('../shared/types').AgyModelInfo[];
  detectedAccount?: string | null;
}): GeminiStatus {
  const discoveredModels = buildGeminiModelsFromAgy(health.models);
  const ready = health.status === 'ready';
  return {
    connector: 'unified-oauth',
    state: ready ? 'ready' : 'signed_out',
    detectedModel: discoveredModels[0]?.label ?? null,
    availableModels: discoveredModels.map((m) => m.label),
    discoveredModels,
    discoveredThinkingLevels: ['low', 'medium', 'high', 'xhigh'],
    detail: ready
      ? 'Signed in with Google (One Account)'
      : 'Sign in with Google',
    detectedEmail: health.detectedAccount ?? null,
  };
}

function getStandaloneCwd(): string {
  const dir = path.join(app.getPath('userData'), 'standalone-cwd');
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    // ignore mkdir race
  }
  return dir;
}

function sendToRenderer(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function resolveSafeWindowBounds(): { x?: number; y?: number; width: number; height: number; maximized: boolean } {
  const saved = store.getSettings().windowBounds;
  if (!saved || !saved.width || !saved.height) {
    return { width: 1280, height: 780, maximized: false };
  }
  const width = Math.max(1020, Math.round(saved.width));
  const height = Math.max(620, Math.round(saved.height));
  if (typeof saved.x === 'number' && typeof saved.y === 'number') {
    const display = screen.getDisplayMatching({ x: saved.x, y: saved.y, width, height });
    const wa = display.workArea;
    const x = Math.max(wa.x, Math.min(saved.x, wa.x + wa.width - 200));
    const y = Math.max(wa.y, Math.min(saved.y, wa.y + wa.height - 150));
    return { x, y, width: Math.min(width, wa.width), height: Math.min(height, wa.height), maximized: Boolean(saved.maximized) };
  }
  return { width, height, maximized: Boolean(saved.maximized) };
}

function createWindow(): void {
  nativeTheme.themeSource = 'dark';
  const winBounds = resolveSafeWindowBounds();
  const iconPath = resolveAssetPath('icon.png');
  mainWindow = new BrowserWindow({
    x: winBounds.x,
    y: winBounds.y,
    width: winBounds.width,
    height: winBounds.height,
    minWidth: 1020,
    minHeight: 620,
    backgroundColor: '#0E1012',
    show: false,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    title: 'TwinPilot',
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#0E1012',
      symbolColor: '#9AA4B2',
      height: 44,
    },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (winBounds.maximized) {
    mainWindow.maximize();
  }

  const settings = store.getSettings();
  const initialResolution = applyGeminiAccountForModel(settings.geminiModel);
  const acctInfo = store.getAccounts();
  const activeProfile =
    initialResolution.profile ??
    acctInfo.accounts.find((a) => a.id === acctInfo.activeAccountId) ??
    acctInfo.accounts[0];

  geminiEmbedded = new GeminiEmbeddedService(mainWindow, activeProfile, {
    onStatus: (status) => sendToRenderer('gemini:status', status),
    onCaptured: (capture) => sendToRenderer('gemini:captured', capture),
    onAccountDetected: (accountId, info) => {
      const changed = store.upsertAccountDetectedInfo(accountId, info);
      if (changed) emitAuthStateChanged();
    },
    onRateLimitHit: async (accountId, reason) => {
      store.markRateLimited(accountId);
      if (!store.getSettings().autoFailoverAccount) {
        emitAuthStateChanged();
        sendToRenderer('bridge:mcpActivity', {
          id: `lim_${Date.now()}`,
          phase: 'failed',
          source: 'Rate Limit',
          model: null,
          preview: `${reason} (auto-failover disabled)`,
          timestamp: Date.now(),
        });
        return null;
      }
      const { accounts } = store.getAccounts();
      const next = pickNextAvailableAccount(accounts, accountId);
      if (!next) {
        emitAuthStateChanged();
        return null;
      }
      store.setActiveAccount(next.id);
      emitAuthStateChanged();
      sendToRenderer('bridge:mcpActivity', {
        id: `failover_${Date.now()}`,
        phase: 'started',
        source: 'Auto-Failover',
        model: next.email ?? next.label,
        preview: `Limit hit (${reason}) — switched to ${next.email ?? next.label}`,
        timestamp: Date.now(),
      });
      return next;
    },
  });

  unifiedAuth = new UnifiedAuthService(mainWindow, agyService, {
    onOverlayChange: (open) => {
      authOverlayOpen = open;
      syncGeminiOverlay();
    },
    onAccountUpdated: (accountId, info) => {
      store.upsertAccountDetectedInfo(accountId, info);
      emitAuthStateChanged();
    },
  });

  if (settings.autoWatchGemini) {
    geminiEmbedded.setAutoWatch(true);
  }
  geminiEmbedded.setHostVisible(!startHidden);
  // Defer eager hidden Gemini window creation slightly so startup stays fast and light.
  // Never spawn the hidden Electron Gemini renderer when using real Chrome/Edge browser mode.
  if (settings.combo !== 'agy-solo' && settings.geminiConnector === 'embedded') {
    setTimeout(() => {
      if (
        mainWindow &&
        !mainWindow.isDestroyed() &&
        store.getSettings().geminiConnector === 'embedded'
      ) {
        geminiEmbedded?.ensureWindow(activeProfile);
      }
    }, 1200);
  }

  let saveBoundsTimer: NodeJS.Timeout | null = null;
  const scheduleSaveBounds = () => {
    if (saveBoundsTimer) clearTimeout(saveBoundsTimer);
    saveBoundsTimer = setTimeout(() => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      const maximized = mainWindow.isMaximized();
      const b = maximized ? mainWindow.getNormalBounds() : mainWindow.getBounds();
      store.updateSettings({
        windowBounds: { x: b.x, y: b.y, width: b.width, height: b.height, maximized },
      });
    }, 350);
  };

  mainWindow.on('resize', scheduleSaveBounds);
  mainWindow.on('move', scheduleSaveBounds);
  mainWindow.on('maximize', scheduleSaveBounds);
  mainWindow.on('unmaximize', scheduleSaveBounds);

  mainWindow.on('hide', () => {
    geminiEmbedded?.setHostVisible(false);
  });

  mainWindow.on('minimize', () => {
    geminiEmbedded?.setHostVisible(false);
  });

  mainWindow.on('show', () => {
    geminiEmbedded?.setHostVisible(true);
  });

  mainWindow.on('restore', () => {
    geminiEmbedded?.setHostVisible(true);
  });

  mainWindow.on('close', (e) => {
    if (!isQuitting && store.getSettings().closeToTray) {
      e.preventDefault();
      geminiEmbedded?.setOverlayOpen(true);
      geminiEmbedded?.setHostVisible(false);
      mainWindow?.hide();
    }
  });

  mainWindow.once('ready-to-show', () => {
    if (!startHidden) {
      mainWindow?.show();
    } else {
      geminiEmbedded?.setOverlayOpen(true);
      logEvent('INFO', 'Started silently in System Tray (--hidden)');
    }
  });

  mainWindow.on('closed', () => {
    if (saveBoundsTimer) clearTimeout(saveBoundsTimer);
    unifiedAuth?.destroy();
    unifiedAuth = null;
    geminiEmbedded?.destroy();
    geminiEmbedded = null;
    mainWindow = null;
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
}

function registerIpcHandlers(): void {
  // App & Settings
  ipcMain.handle('app:getSettings', () => store.getSettings());
  ipcMain.handle('app:updateSettings', (_e, partial: Partial<AppSettings>) => {
    const updated = store.updateSettings(partial);
    if (partial.autoWatchGemini !== undefined) {
      geminiEmbedded?.setAutoWatch(partial.autoWatchGemini);
    }
    if (partial.geminiConnector === 'gemini-web' || partial.geminiConnector === 'unified-oauth' || partial.geminiConnector === 'chrome-bridge') {
      geminiEmbedded?.releaseWindows();
      if (partial.geminiConnector !== 'gemini-web') {
        geminiWebService?.stopHeadless();
      }
      if (partial.geminiConnector === 'gemini-web' && geminiWebService) {
        const accts = store.getAccounts();
        const activeProfile =
          accts.accounts.find((a) => a.id === accts.activeAccountId) ?? accts.accounts[0];
        if (activeProfile) {
          void geminiWebService.probeStatus(activeProfile, { spawnIfMissing: false });
        }
      } else if (partial.geminiConnector === 'unified-oauth') {
        void agyService
          .getHealthAndModels(false)
          .then((h) => sendToRenderer('gemini:status', resolveUnifiedGeminiStatusFromHealth(h)));
      } else if (bridgeServer) {
        void bridgeServer.getGeminiStatus().then((st) => sendToRenderer('gemini:status', st));
      }
    } else if (partial.geminiConnector === 'embedded') {
      geminiWebService?.stopHeadless();
      const accts = store.getAccounts();
      const activeProfile =
        accts.accounts.find((a) => a.id === accts.activeAccountId) ?? accts.accounts[0];
      if (activeProfile && store.getSettings().combo !== 'agy-solo') {
        geminiEmbedded?.ensureWindow(activeProfile);
        void geminiEmbedded?.getStatus().then((st) => sendToRenderer('gemini:status', st));
      }
    }
    if (partial.clipboardWatch !== undefined) {
      companionService?.setClipboardWatch(partial.clipboardWatch);
    }
    if (partial.launchAtLogin !== undefined) {
      applyLoginItem(partial.launchAtLogin);
      rebuildTrayMenu();
    }
    if (partial.closeToTray !== undefined) {
      rebuildTrayMenu();
    }
    return updated;
  });
  ipcMain.handle('app:getSystemStatus', () => ({
    isPackaged: app.isPackaged,
    launchAtLogin: store.getSettings().launchAtLogin,
    closeToTray: store.getSettings().closeToTray,
    exePath: process.execPath,
    logPath: getLogFilePath(),
    version: app.getVersion(),
  }));
  ipcMain.handle('app:quitApp', () => {
    isQuitting = true;
    app.quit();
  });
  ipcMain.handle('app:getTelemetry', () => store.getTelemetry());
  ipcMain.handle('app:resetTelemetry', () => store.resetTelemetry());
  ipcMain.handle('app:openExternal', async (_e, url: string) => {
    if (typeof url === 'string' && (url.startsWith('https://') || url.startsWith('http://'))) {
      await shell.openExternal(url);
    }
  });
  ipcMain.handle('app:revealPath', async (_e, targetPath: string) => {
    if (targetPath) {
      await shell.openPath(targetPath);
    }
  });
  ipcMain.handle('app:copyText', (_e, text: string) => {
    clipboard.writeText(String(text ?? ''));
    return true;
  });

  // Attachments (Drag & Drop / Folder / File / ZIP import)
  ipcMain.handle(
    'attachments:ingestPaths',
    (_e, rawPaths: string[], workspaceRoot?: string | null) =>
      ingestAttachmentPaths(
        Array.isArray(rawPaths) ? rawPaths : [],
        workspaceRoot ?? store.getSettings().workspaceRoot,
        app.getPath('userData'),
      ),
  );
  ipcMain.handle('attachments:pickFiles', async (_e, workspaceRoot?: string | null) => {
    if (!mainWindow) return [];
    dialogOverlayOpen = true;
    syncGeminiOverlay();
    try {
      const res = await dialog.showOpenDialog(mainWindow, {
        title: 'Attach Files, ZIPs, Images, or Documents',
        properties: ['openFile', 'multiSelections'],
      });
      if (res.canceled || res.filePaths.length === 0) return [];
      return ingestAttachmentPaths(
        res.filePaths,
        workspaceRoot ?? store.getSettings().workspaceRoot,
        app.getPath('userData'),
      );
    } finally {
      dialogOverlayOpen = false;
      syncGeminiOverlay();
    }
  });
  ipcMain.handle('attachments:pickFolders', async (_e, workspaceRoot?: string | null) => {
    if (!mainWindow) return [];
    dialogOverlayOpen = true;
    syncGeminiOverlay();
    try {
      const res = await dialog.showOpenDialog(mainWindow, {
        title: 'Attach Folder(s) to Chat',
        properties: ['openDirectory', 'multiSelections'],
      });
      if (res.canceled || res.filePaths.length === 0) return [];
      return ingestAttachmentPaths(
        res.filePaths,
        workspaceRoot ?? store.getSettings().workspaceRoot,
        app.getPath('userData'),
      );
    } finally {
      dialogOverlayOpen = false;
      syncGeminiOverlay();
    }
  });

  // Workspace
  ipcMain.handle('workspace:pickDirectory', async () => {
    if (!mainWindow) return null;
    // Temporarily hide WebContentsView so native folder dialog isn't visually obscured
    dialogOverlayOpen = true;
    syncGeminiOverlay();
    try {
      const res = await dialog.showOpenDialog(mainWindow, {
        title: 'Open Project Workspace',
        properties: ['openDirectory'],
      });
      if (res.canceled || res.filePaths.length === 0) return null;
      return res.filePaths[0];
    } finally {
      dialogOverlayOpen = false;
      syncGeminiOverlay();
    }
  });
  ipcMain.handle(
    'workspace:createNew',
    async (_e, args?: { suggestedName?: string; parentDir?: string }) => {
      const rawSlug = String(args?.suggestedName ?? 'new-project')
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40) || 'new-project';

      if (args?.parentDir && args.parentDir.trim()) {
        const baseDir = path.resolve(args.parentDir.trim());
        fs.mkdirSync(baseDir, { recursive: true });
        let targetDir = path.join(baseDir, rawSlug);
        let n = 2;
        while (fs.existsSync(targetDir)) {
          targetDir = path.join(baseDir, `${rawSlug}-${n}`);
          n += 1;
        }
        fs.mkdirSync(targetDir, { recursive: true });
        invalidateWorkspaceCache();
        agyService.disposeWarmWorkers();
        const opened = store.openWorkspace(targetDir);
        return {
          canceled: false,
          path: targetDir,
          settings: opened.settings,
          workspaces: opened.workspaces,
        };
      }

      if (!mainWindow) {
        return {
          canceled: true,
          path: null,
          settings: store.getSettings(),
          workspaces: store.getSavedWorkspaces(),
        };
      }

      const defaultParent = path.join(app.getPath('documents'), 'TwinPilot Projects');
      try {
        fs.mkdirSync(defaultParent, { recursive: true });
      } catch {
        // ignore if documents folder isn't writable
      }
      dialogOverlayOpen = true;
      syncGeminiOverlay();
      try {
        const res = await dialog.showSaveDialog(mainWindow, {
          title: 'Create New Project Folder',
          defaultPath: path.join(defaultParent, rawSlug),
          buttonLabel: 'Create Folder',
        });
        if (res.canceled || !res.filePath) {
          return {
            canceled: true,
            path: null,
            settings: store.getSettings(),
            workspaces: store.getSavedWorkspaces(),
          };
        }
        const targetDir = path.resolve(res.filePath);
        fs.mkdirSync(targetDir, { recursive: true });
        invalidateWorkspaceCache();
        agyService.disposeWarmWorkers();
        const opened = store.openWorkspace(targetDir);
        return {
          canceled: false,
          path: targetDir,
          settings: opened.settings,
          workspaces: opened.workspaces,
        };
      } finally {
        dialogOverlayOpen = false;
        syncGeminiOverlay();
      }
    },
  );
  ipcMain.handle('capabilities:get', (_e, workspaceRoot?: string | null, forceRefresh?: boolean) =>
    scanAntigravityCapabilities({
      workspaceRoot: workspaceRoot ?? store.getSettings().workspaceRoot,
      forceRefresh: Boolean(forceRefresh),
    }),
  );
  ipcMain.handle(
    'capabilities:inspect',
    (_e, query: CapabilitiesInspectQuery, workspaceRoot?: string | null) => {
      const snapshot = scanAntigravityCapabilities({
        workspaceRoot: workspaceRoot ?? store.getSettings().workspaceRoot,
      });
      return inspectCapabilitiesDetail(snapshot, query ?? {});
    },
  );
  ipcMain.handle('workspace:listSaved', () => store.getSavedWorkspaces());
  ipcMain.handle('workspace:open', (_e, dirPath: string) => {
    invalidateWorkspaceCache();
    agyService.disposeWarmWorkers();
    const res = store.openWorkspace(dirPath);
    if (res.settings.geminiConnector === 'unified-oauth') {
      void agyService.getHealthAndModels(false).then((h) => {
        if (h.status === 'ready') {
          const resolved = resolveUnifiedPlannerSlug(
            res.settings.geminiModel,
            res.settings.geminiEffort,
            h.models,
          );
          agyService.prewarmPlanner({
            workspaceRoot: dirPath,
            model: resolved.slug,
            effort: resolved.effort,
          });
        }
      }).catch(() => {});
    }
    return res;
  });
  ipcMain.handle('workspace:close', () => {
    invalidateWorkspaceCache();
    agyService.disposeWarmWorkers();
    return store.closeWorkspace();
  });
  ipcMain.handle('workspace:togglePin', (_e, dirPath: string) => store.togglePinWorkspace(dirPath));
  ipcMain.handle('workspace:removeSaved', (_e, dirPath: string) => store.removeSavedWorkspace(dirPath));

  // Persistent Chat History
  ipcMain.handle(
    'history:list',
    (_e, opts?: { workspaceRoot?: string | null; query?: string }) => chatHistory.list(opts),
  );
  ipcMain.handle('history:get', (_e, sessionId: string) => chatHistory.get(sessionId));
  ipcMain.handle('history:save', (_e, session: ChatSessionRecord) => chatHistory.save(session));
  ipcMain.handle('history:rename', (_e, sessionId: string, title: string) =>
    chatHistory.rename(sessionId, title),
  );
  ipcMain.handle('history:delete', (_e, sessionId: string) => ({
    ok: chatHistory.delete(sessionId),
  }));
  ipcMain.handle('workspace:scanTree', (_e, rootDir: string) => scanWorkspaceTree(rootDir, 5, true));
  ipcMain.handle('workspace:readFiles', (_e, rootDir: string, relPaths: string[]) =>
    readWorkspaceFiles(rootDir, relPaths),
  );
  ipcMain.handle('workspace:getGitSummary', (_e, rootDir: string) => getGitSummary(rootDir, true));
  ipcMain.handle('workspace:parseResponse', (_e, markdown: string) =>
    parseGeminiResponse(markdown),
  );
  ipcMain.handle('workspace:previewApply', (_e, rootDir: string, blocks: ParsedFileBlock[]) =>
    previewDirectApply(rootDir, blocks),
  );
  ipcMain.handle('workspace:applyBlocks', (_e, rootDir: string, blocks: ParsedFileBlock[]) => {
    const result = patchManager.apply(rootDir, blocks);
    if (result.ok) {
      store.recordDirectApply(result.appliedPaths.length);
    }
    return result;
  });
  ipcMain.handle('workspace:undoApply', (_e, rootDir: string, batchId: string) =>
    patchManager.undo(rootDir, batchId),
  );
  ipcMain.handle('workspace:getUndoHistory', () => patchManager.getHistorySummary());
  ipcMain.handle(
    'workspace:packPrompt',
    async (
      _e,
      args: {
        rootDir: string;
        userTask: string;
        combo: WorkflowCombo;
        relPaths: string[];
        includeGitStatus: boolean;
        includeGitDiff: boolean;
        lastError: string;
        geminiEffort?: GeminiEffort;
        customTemplate?: string;
      },
    ) => {
      const tree = args.rootDir ? scanWorkspaceTree(args.rootDir, 3) : [];
      const treeLines = flattenTreePaths(tree, 80);
      const files = args.rootDir && args.relPaths.length > 0
        ? readWorkspaceFiles(args.rootDir, args.relPaths).filter((f) => !f.error)
        : [];
      let gitStatus: string[] | undefined;
      let gitDiff: string | undefined;
      let gitSummaryObj: import('../shared/types').GitSummary | null = null;
      if (args.rootDir) {
        gitSummaryObj = await getGitSummary(args.rootDir);
        if (gitSummaryObj.isGitRepo) {
          if (args.includeGitStatus) gitStatus = gitSummaryObj.statusLines;
          if (args.includeGitDiff) gitDiff = gitSummaryObj.diffText;
        }
      }
      const briefData = args.rootDir
        ? projectBriefService.getOrCreate(args.rootDir, gitSummaryObj)
        : null;
      const briefBlocks = formatBriefForPrompt(briefData, { includeFullBrief: true });
      const prompt = packPromptForGemini({
        userTask: args.userTask,
        combo: args.combo,
        workspaceName: args.rootDir ? path.basename(args.rootDir) : 'Unselected Workspace',
        fileTreeLines: treeLines,
        files,
        gitStatus,
        gitDiff,
        lastError: args.lastError,
        geminiEffort: args.geminiEffort,
        customTemplate: args.customTemplate,
        projectRules: briefBlocks.rulesBlock,
        projectBrief: briefBlocks.briefBlock,
        accountHandoffNote: briefBlocks.handoffBlock,
      });
      const estimatedTokens = estimateTokens(prompt);
      const currentModel = store.getSettings().geminiModel;
      store.recordGeminiPrompt(estimatedTokens, {
        accountId: resolveEffectiveGeminiAccountId(currentModel),
        model: currentModel,
      });
      if (args.combo === 'think-build-review' && (args.includeGitDiff || args.lastError)) {
        store.recordReviewLoop();
      }
      return {
        prompt,
        estimatedTokens,
        attachedCount: files.length,
      };
    },
  );
  ipcMain.handle(
    'workspace:autoPackPrompt',
    async (
      _e,
      args: {
        rootDir: string;
        userTask: string;
        combo: WorkflowCombo;
        pinnedPaths: string[];
        includeGitStatus: boolean;
        includeGitDiff: boolean;
        lastError: string;
        autoAttach: boolean;
        geminiEffort?: GeminiEffort;
        customTemplate?: string;
        recentBuilderNote?: string;
        attachments?: ChatAttachment[];
        commandMode?: 'plan' | 'goal' | 'review' | null;
        compactedContext?: string | null;
        customWorkflowNote?: string | null;
        isFollowUp?: boolean;
        capabilitiesAlreadySent?: boolean;
      },
    ) => {
      const hasAttachments = Array.isArray(args.attachments) && args.attachments.length > 0;
      const attachedItemsBlock = hasAttachments
        ? formatAttachmentsForPrompt(args.attachments)
        : '';
      const hasWorkspace = Boolean(args.rootDir && args.rootDir.trim());
      const activeConnector = store.getSettings().geminiConnector;
      const isGeminiWeb = activeConnector === 'gemini-web';
      const isLeanStandalone =
        !hasWorkspace &&
        !hasAttachments &&
        !args.commandMode &&
        !args.customWorkflowNote &&
        args.pinnedPaths.length === 0 &&
        !args.lastError &&
        isLeanStandalonePrompt(args.userTask);

      // Fast conversational path: skip disk scan, git checks, and file attachment for greetings & general standalone Q&A
      if (
        (!hasAttachments &&
          !args.commandMode &&
          !args.customWorkflowNote &&
          args.pinnedPaths.length === 0 &&
          !args.lastError &&
          isFastConversationalPrompt(args.userTask)) ||
        isLeanStandalone
      ) {
        const wsName = hasWorkspace ? path.basename(args.rootDir) : '';
        const promptLines = [
          wsName && !args.isFollowUp ? `Workspace: ${wsName}` : '',
          args.compactedContext?.trim() && !args.isFollowUp
            ? `Earlier context:\n${args.compactedContext.trim()}`
            : '',
          args.recentBuilderNote?.trim()
            ? `Recent changes applied:\n${args.recentBuilderNote.trim()}`
            : '',
          args.userTask.trim(),
        ].filter(Boolean);
        const prompt = promptLines.join('\n\n');
        const estimatedTokens = estimateTokens(prompt);
        if (!isGeminiWeb) {
          const currentModel = store.getSettings().geminiModel;
          store.recordGeminiPrompt(estimatedTokens, {
            accountId: resolveEffectiveGeminiAccountId(currentModel),
            model: currentModel,
          });
        }
        return {
          prompt,
          estimatedTokens,
          attachedCount: 0,
          capabilitiesSent: false,
          autoContext: {
            selectedPaths: [],
            reasonSummary: isLeanStandalone
              ? 'Fast standalone reply (zero extra overhead).'
              : 'Fast conversational reply (no file scan needed).',
            scores: [],
          },
        };
      }

      const effort: GeminiEffort = args.geminiEffort ?? store.getSettings().geminiEffort ?? 'medium';
      const effortLower = String(effort).toLowerCase();
      const contextBudget =
        effortLower === 'off' || effortLower === 'minimal' || effortLower === 'low'
          ? { maxFiles: 3, maxTotalBytes: 24_000 }
          : effortLower === 'xhigh' || effortLower === 'max'
            ? { maxFiles: 12, maxTotalBytes: 88_000 }
            : effortLower === 'high'
              ? { maxFiles: 10, maxTotalBytes: 72_000 }
              : { maxFiles: 7, maxTotalBytes: 48_000 };

      const fullTree = hasWorkspace ? scanWorkspaceTree(args.rootDir, 5, true) : [];
      const skipRepeatedProjectMeta = isGeminiWeb && Boolean(args.isFollowUp);
      const treeLines = skipRepeatedProjectMeta ? [] : flattenTreePaths(fullTree, 80);

      let gitStatus: string[] = [];
      let gitDiff = '';
      let gitSummaryObj: import('../shared/types').GitSummary | null = null;
      if (hasWorkspace) {
        gitSummaryObj = await getGitSummary(args.rootDir, true);
        if (gitSummaryObj.isGitRepo) {
          gitStatus = gitSummaryObj.statusLines;
          if (args.includeGitDiff || effortLower === 'high' || effortLower === 'xhigh' || effortLower === 'max') {
            gitDiff = gitSummaryObj.diffText;
          }
        }
      }

      const briefData = hasWorkspace
        ? projectBriefService.getOrCreate(args.rootDir, gitSummaryObj)
        : null;
      const briefBlocks = skipRepeatedProjectMeta && !briefData?.meta.accountHandoffPending
        ? {
            rulesBlock: formatBriefForPrompt(briefData, { includeFullBrief: false }).rulesBlock,
            briefBlock: '',
            handoffBlock: '',
          }
        : formatBriefForPrompt(briefData, { includeFullBrief: true });

      const explicitCapsInspect =
        /\b(?:list|show|what|which|installed)\b.*\b(?:mcp|skills?|rules?|plugins?|tools?)\b/i.test(
          args.userTask,
        );
      const includeCaps = args.capabilitiesAlreadySent
        ? explicitCapsInspect
        : !skipRepeatedProjectMeta || mentionsAntigravityCapabilities(args.userTask);
      const capabilitiesSnapshot = includeCaps
        ? scanAntigravityCapabilities({
            workspaceRoot: hasWorkspace ? args.rootDir : null,
          })
        : null;
      const capabilitiesBlock = capabilitiesSnapshot
        ? buildCapabilitiesManifestForPrompt(
            capabilitiesSnapshot,
            args.userTask,
            hasWorkspace ? args.rootDir : null,
          )
        : '';

      const autoContext = hasWorkspace
        ? args.autoAttach
          ? selectAutomaticContext(args.rootDir, args.userTask, gitStatus, {
              maxFiles: contextBudget.maxFiles,
              maxTotalBytes: contextBudget.maxTotalBytes,
              pinnedPaths: args.pinnedPaths,
              preScannedTree: fullTree,
            })
          : {
              selectedPaths: args.pinnedPaths,
              reasonSummary: args.pinnedPaths.length
                ? `Using ${args.pinnedPaths.length} pinned file(s).`
                : 'Auto-attach off; sent prompt + structure.',
              scores: args.pinnedPaths.map((p) => ({ path: p, reason: 'pinned' })),
            }
        : {
            selectedPaths: [],
            reasonSummary: 'Standalone chat — no project folder attached.',
            scores: [],
          };

      const files =
        hasWorkspace && autoContext.selectedPaths.length > 0
          ? readWorkspaceFiles(args.rootDir, autoContext.selectedPaths).filter((f) => !f.error)
          : [];

      const prompt = packPromptForGemini({
        userTask: args.userTask,
        combo: args.combo,
        workspaceName: hasWorkspace ? path.basename(args.rootDir) : 'Standalone Chat (no folder attached)',
        fileTreeLines: treeLines,
        files,
        gitStatus: args.includeGitStatus ? gitStatus : undefined,
        gitDiff: gitDiff || undefined,
        lastError: args.lastError,
        geminiEffort: effort,
        customTemplate: args.customTemplate,
        projectRules: briefBlocks.rulesBlock,
        projectBrief: briefBlocks.briefBlock,
        accountHandoffNote: briefBlocks.handoffBlock,
        recentBuilderNote: args.recentBuilderNote,
        attachedItemsBlock: attachedItemsBlock || undefined,
        capabilitiesBlock: capabilitiesBlock || undefined,
        compactedContext: args.compactedContext,
        commandMode: args.commandMode,
        customWorkflowNote: args.customWorkflowNote,
        // Gemini Chat web already provides native <model-thoughts>; skip duplicate XML thinking
        includeThinkingBlock: !isGeminiWeb,
        isStandaloneChat: !hasWorkspace,
      });

      const estimatedTokens = estimateTokens(prompt);
      if (!isGeminiWeb) {
        const currentModel = store.getSettings().geminiModel;
        store.recordGeminiPrompt(estimatedTokens, {
          accountId: resolveEffectiveGeminiAccountId(currentModel),
          model: currentModel,
        });
      }
      if (args.combo === 'think-build-review' && (gitDiff || args.lastError)) {
        store.recordReviewLoop();
      }
      return {
        prompt,
        estimatedTokens,
        attachedCount: files.length,
        capabilitiesSent: Boolean(capabilitiesBlock),
        autoContext,
      };
    },
  );

  // Antigravity CLI
  ipcMain.handle('agy:getHealth', async (_e, forceRefresh?: boolean) => {
    const health = await agyService.getHealthAndModels(Boolean(forceRefresh));
    if (health.detectedAccount) {
      const { accounts } = store.getAccounts();
      const matched = accounts.find(
        (a) => a.email && a.email.toLowerCase() === health.detectedAccount!.toLowerCase(),
      );
      if (matched && store.getAccountRouting().activeAgyAccountId !== matched.id) {
        store.setActiveAgyAccount(matched.id);
        emitAuthStateChanged();
      }
    }
    return health;
  });
  ipcMain.handle('agy:fixSettings', async () => {
    agyService.fixSettingsProvider();
    return agyService.getHealthAndModels(true);
  });
  ipcMain.handle('agy:launchLogin', async () => {
    if (!unifiedAuth) {
      return { ok: false, message: 'Window is not ready for Google sign-in.' };
    }
    const { accounts, activeAccountId } = store.getAccounts();
    const routing = store.getAccountRouting();
    const target =
      accounts.find((a) => a.id === routing.executorAccountId) ??
      accounts.find((a) => a.id === activeAccountId) ??
      accounts[0];
    if (!target) {
      return { ok: false, message: 'No account profile found.' };
    }
    const res = await unifiedAuth.connectAgyWithPartition(target);
    if (res.ok) {
      store.setActiveAgyAccount(target.id);
      store.updateAccountRouting({ executorAccountId: target.id });
      emitAuthStateChanged();
    }
    return { ok: res.ok, message: res.message };
  });
  ipcMain.handle(
    'agy:runPrompt',
    (
      _e,
      args: {
        prompt: string;
        workspaceRoot: string;
        model: string;
        effort: AgyEffort;
        mode: AgyMode;
        skipPermissions?: boolean;
        conversationId?: string | null;
        extraDirs?: string[];
        recordSource?: 'handoff' | 'solo' | 'verify';
      },
    ) => {
      const { activeAccountId } = store.getAccounts();
      const routing = store.getAccountRouting();
      const agyAccountId =
        routing.activeAgyAccountId ?? routing.executorAccountId ?? activeAccountId ?? null;
      store.recordAgyPrompt({ accountId: agyAccountId });
      return agyService.runPrompt(args, (event) => {
        if (event.kind === 'done' && args.workspaceRoot) {
          invalidateWorkspaceCache(args.workspaceRoot);
        }
        sendToRenderer('agy:event', event);
      });
    },
  );
  ipcMain.handle('agy:getUsage', async (_e, forceRefresh?: boolean) =>
    agyService.getLiveUsage(Boolean(forceRefresh)),
  );
  ipcMain.handle(
    'agy:runPlannerPrompt',
    async (
      _e,
      args: {
        prompt: string;
        workspaceRoot: string;
        model: string;
        effort: AgyEffort;
        conversationId?: string | null;
        extraDirs?: string[];
        turnId?: string;
      },
    ) => {
      const health = await agyService.getHealthAndModels(false).catch(() => null);
      const resolved = resolveUnifiedPlannerSlug(
        args.model,
        args.effort,
        health?.models ?? [],
      );
      store.recordGeminiPrompt(estimateTokens(args.prompt), {
        accountId: resolveEffectiveGeminiAccountId(args.model),
        model: resolved.label,
      });
      return agyService.runPlannerPrompt(
        {
          prompt: args.prompt,
          workspaceRoot: args.workspaceRoot?.trim() ? args.workspaceRoot : getStandaloneCwd(),
          model: resolved.slug,
          effort: resolved.effort,
          conversationId: args.conversationId,
          extraDirs: args.extraDirs,
        },
        (evt) => {
          sendToRenderer('agy:plannerEvent', { ...evt, turnId: args.turnId });
        },
      );
    },
  );
  ipcMain.handle(
    'agy:prewarmPlanner',
    async (
      _e,
      args: {
        workspaceRoot: string;
        model: string;
        effort: AgyEffort;
        conversationId?: string | null;
      },
    ) => {
      const health = await agyService.getHealthAndModels(false).catch(() => null);
      if (health && health.status !== 'ready') {
        return { ok: false };
      }
      const resolved = resolveUnifiedPlannerSlug(
        args.model,
        args.effort,
        health?.models ?? [],
      );
      return agyService.prewarmPlanner({
        workspaceRoot: args.workspaceRoot?.trim() ? args.workspaceRoot : getStandaloneCwd(),
        model: resolved.slug,
        effort: resolved.effort,
        conversationId: args.conversationId ?? null,
      });
    },
  );
  ipcMain.handle(
    'agy:prewarmBuilder',
    async (
      _e,
      args: {
        workspaceRoot: string;
        model: string;
        effort: AgyEffort;
        mode: AgyMode;
        skipPermissions?: boolean;
        conversationId?: string | null;
      },
    ) => {
      const health = await agyService.getHealthAndModels(false).catch(() => null);
      if (health && health.status !== 'ready') {
        return { ok: false };
      }
      return agyService.prewarmBuilder(args);
    },
  );
  ipcMain.handle(
    'agy:resetSessionWorkers',
    async (
      _e,
      args?: {
        workspaceRoot?: string;
        plannerModel?: string;
        plannerEffort?: AgyEffort;
        plannerConversationId?: string | null;
        prewarm?: boolean;
      },
    ) => {
      if (!args?.prewarm) {
        return agyService.resetSessionWorkers({ prewarm: false });
      }
      const health = await agyService.getHealthAndModels(false).catch(() => null);
      if (!health || health.status !== 'ready') {
        return agyService.resetSessionWorkers({ prewarm: false });
      }
      const s = store.getSettings();
      const resolved = resolveUnifiedPlannerSlug(
        args.plannerModel || s.geminiModel,
        args.plannerEffort || s.geminiEffort,
        health.models,
      );
      const targetRoot =
        args.workspaceRoot !== undefined
          ? args.workspaceRoot.trim() || getStandaloneCwd()
          : s.workspaceRoot?.trim() || getStandaloneCwd();
      return agyService.resetSessionWorkers({
        workspaceRoot: targetRoot,
        plannerModel: resolved.slug,
        plannerEffort: resolved.effort,
        plannerConversationId: args.plannerConversationId ?? null,
        prewarm: true,
      });
    },
  );
  ipcMain.handle('agy:cancelPlanner', () => {
    agyService.cancelPlanner();
  });
  ipcMain.handle('agy:cancel', () => {
    agyService.cancel();
  });

  // Embedded Gemini WebContentsView
  ipcMain.handle('gemini:setBounds', (_e, bounds: BoundsRect | null) => {
    geminiEmbedded?.setBounds(bounds);
  });
  ipcMain.handle('gemini:setOverlayOpen', (_e, open: boolean) => {
    drawerOverlayOpen = open;
    syncGeminiOverlay();
  });
  ipcMain.handle('gemini:reload', () => geminiEmbedded?.reload());
  ipcMain.handle('gemini:newChat', async () => {
    const s = store.getSettings();
    if (s.geminiConnector === 'gemini-web' && geminiWebService) {
      const accts = store.getAccounts();
      const activeProfile =
        accts.accounts.find((a) => a.id === accts.activeAccountId) ?? accts.accounts[0];
      if (activeProfile) {
        await geminiWebService.newChat(activeProfile);
      }
      return;
    }
    if (s.geminiConnector === 'unified-oauth') {
      const health = await agyService.getHealthAndModels(false).catch(() => null);
      if (health && health.status === 'ready') {
        const resolved = resolveUnifiedPlannerSlug(
          s.geminiModel,
          s.geminiEffort,
          health.models,
        );
        agyService.resetSessionWorkers({
          workspaceRoot: getStandaloneCwd(),
          plannerModel: resolved.slug,
          plannerEffort: resolved.effort,
          plannerConversationId: null,
          prewarm: true,
        });
      } else {
        agyService.disposeWarmWorkers();
      }
      return;
    }
    if (s.geminiConnector === 'chrome-bridge' && bridgeServer) {
      return bridgeServer.newChat();
    }
    return geminiEmbedded?.newChat();
  });
  ipcMain.handle('gemini:goHome', () => geminiEmbedded?.goHome());
  ipcMain.handle('gemini:openDevTools', () => geminiEmbedded?.openDevTools());
  ipcMain.handle('gemini:openWorkerWindow', () => geminiEmbedded?.showWindow());
  ipcMain.handle('gemini:getStatus', async () => {
    const conn = store.getSettings().geminiConnector;
    if (conn === 'gemini-web' && geminiWebService) {
      const accts = store.getAccounts();
      const activeProfile =
        accts.accounts.find((a) => a.id === accts.activeAccountId) ?? accts.accounts[0];
      if (activeProfile) {
        return geminiWebService.probeStatus(activeProfile, { spawnIfMissing: false });
      }
    }
    if (conn === 'unified-oauth') {
      const health = await agyService.getHealthAndModels(false);
      return resolveUnifiedGeminiStatusFromHealth(health);
    }
    if (conn === 'chrome-bridge' && bridgeServer) {
      return bridgeServer.getGeminiStatus();
    }
    if (!geminiEmbedded) {
      return {
        connector: 'embedded',
        state: 'disconnected',
        detectedModel: null,
        availableModels: [],
        detail: 'Window not ready',
      };
    }
    return geminiEmbedded.getStatus();
  });
  ipcMain.handle('gemini:refreshModels', async () => {
    const conn = store.getSettings().geminiConnector;
    if (conn === 'gemini-web' && geminiWebService) {
      const accts = store.getAccounts();
      const activeProfile =
        accts.accounts.find((a) => a.id === accts.activeAccountId) ?? accts.accounts[0];
      if (activeProfile) {
        return geminiWebService.refreshModels(activeProfile);
      }
    }
    if (conn === 'unified-oauth') {
      const health = await agyService.getHealthAndModels(true);
      return resolveUnifiedGeminiStatusFromHealth(health);
    }
    if (conn === 'chrome-bridge' && bridgeServer) {
      return bridgeServer.refreshModels();
    }
    if (!geminiEmbedded) {
      return {
        connector: 'embedded',
        state: 'disconnected',
        detectedModel: null,
        availableModels: [],
        detail: 'Window not ready',
      };
    }
    return geminiEmbedded.refreshModels();
  });
  ipcMain.handle('gemini:injectPrompt', async (_e, text: string, autoSubmit: boolean) => {
    if (store.getSettings().geminiConnector === 'chrome-bridge') {
      return bridgeServer
        ? bridgeServer.injectPrompt(text, autoSubmit)
        : { ok: false, message: 'Browser bridge server is not running.' };
    }
    const resolved = applyGeminiAccountForModel(store.getSettings().geminiModel);
    if (resolved.switched) {
      await new Promise((r) => setTimeout(r, 1400));
    }
    return geminiEmbedded
      ? geminiEmbedded.injectPrompt(text, autoSubmit)
      : { ok: false, message: 'Embedded Gemini pane not available.' };
  });
  ipcMain.handle('gemini:selectModel', async (_e, modelLabel: string, effort?: GeminiEffort) => {
    const effectiveEffort = effort ?? store.getSettings().geminiEffort;
    const conn = store.getSettings().geminiConnector;
    if (conn === 'gemini-web' && geminiWebService) {
      const accts = store.getAccounts();
      const activeProfile =
        accts.accounts.find((a) => a.id === accts.activeAccountId) ?? accts.accounts[0];
      if (activeProfile && geminiWebService.hasSavedProfile(activeProfile.id)) {
        return geminiWebService.selectModel(activeProfile, modelLabel, effectiveEffort);
      }
      return { ok: true, message: `Gemini Chat set to ${modelLabel} (${effectiveEffort}).`, activeModel: modelLabel };
    }
    if (conn === 'unified-oauth') {
      return { ok: true, message: `Planner set to ${modelLabel} (${effectiveEffort}).`, activeModel: modelLabel };
    }
    if (conn === 'chrome-bridge') {
      return bridgeServer
        ? bridgeServer.selectModel(modelLabel, effectiveEffort)
        : { ok: false, message: 'Browser bridge server is not running.' };
    }
    const resolved = applyGeminiAccountForModel(modelLabel);
    if (resolved.switched) {
      await new Promise((r) => setTimeout(r, 1400));
    }
    return geminiEmbedded
      ? geminiEmbedded.selectModel(modelLabel, effectiveEffort)
      : { ok: false, message: 'Embedded Gemini pane not available.' };
  });
  ipcMain.handle('gemini:captureLatest', () => {
    if (store.getSettings().geminiConnector === 'chrome-bridge') {
      return bridgeServer
        ? bridgeServer.captureLatest()
        : { ok: false, markdown: '', message: 'Browser bridge server is not running.' };
    }
    return geminiEmbedded
      ? geminiEmbedded.captureLatestResponse()
      : { ok: false, markdown: '', message: 'Embedded Gemini pane not available.' };
  });
  ipcMain.handle('gemini:setAutoWatch', (_e, enabled: boolean) => {
    geminiEmbedded?.setAutoWatch(enabled);
  });
  ipcMain.handle('gemini:listAccounts', () => store.getAccounts());
  ipcMain.handle('gemini:addAccount', (_e, label?: string) => {
    const res = store.addAccount(label);
    geminiEmbedded?.switchAccount(res.created);
    emitAuthStateChanged();
    return res;
  });
  ipcMain.handle('gemini:removeAccount', (_e, accountId: string) => {
    geminiEmbedded?.removeAccountView(accountId);
    const res = store.removeAccount(accountId);
    const active = res.accounts.find((a) => a.id === res.activeAccountId);
    if (active) geminiEmbedded?.switchAccount(active);
    emitAuthStateChanged();
    return res;
  });
  ipcMain.handle('gemini:switchAccount', (_e, accountId: string) => {
    const res = store.setActiveAccount(accountId);
    if (!res.ok || !res.active) {
      return {
        ok: false,
        accounts: res.accounts,
        activeAccountId: res.activeAccountId,
        message: 'Account profile not found.',
      };
    }
    if (store.getSettings().geminiConnector === 'gemini-web' && geminiWebService) {
      void geminiWebService.probeStatus(res.active, { spawnIfMissing: false });
    } else {
      geminiEmbedded?.switchAccount(res.active);
    }
    emitAuthStateChanged();
    return {
      ok: true,
      accounts: res.accounts,
      activeAccountId: res.activeAccountId,
      message: `Switched to ${res.active.email ?? res.active.label}`,
    };
  });
  ipcMain.handle('gemini:getBrowserInfo', () =>
    geminiWebService?.getBrowserInfo() ?? { installed: false, name: null, path: null },
  );
  ipcMain.handle('gemini:cancelWebPrompt', () => {
    geminiWebService?.cancelActivePrompt();
  });
  ipcMain.handle(
    'gemini:runWebPrompt',
    async (
      _e,
      args: { prompt: string; modelLabel?: string; effort?: GeminiEffort; turnId?: string },
    ) => {
      if (!geminiWebService) {
        return {
          ok: false,
          markdown: '',
          thought: '',
          model: null,
          error: 'Gemini Chat service is not initialized.',
          durationMs: 0,
        };
      }
      const accts = store.getAccounts();
      const routing = store.getAccountRouting();
      const resolved = resolveGeminiAccountForModel(
        accts.accounts,
        routing,
        args.modelLabel ?? store.getSettings().geminiModel,
        accts.activeAccountId,
        store.getSettings().autoFailoverAccount,
      );
      const target =
        resolved.account ??
        accts.accounts.find((a) => a.id === accts.activeAccountId) ??
        accts.accounts[0];
      if (!target) {
        return {
          ok: false,
          markdown: '',
          thought: '',
          model: null,
          needsSignIn: true,
          error: 'No Gemini Chat account profile found.',
          durationMs: 0,
        };
      }
      const result = await geminiWebService.runPrompt(
        {
          account: target,
          prompt: args.prompt,
          modelLabel: args.modelLabel,
          effort: args.effort,
          turnId: args.turnId,
        },
        (evt) => {
          sendToRenderer('gemini:webEvent', { ...evt, turnId: args.turnId });
        },
      );
      if (result.ok) {
        store.recordGeminiPrompt(estimateTokens(args.prompt), {
          accountId: target.id,
          model: result.model || args.modelLabel || 'Gemini Chat',
        });
      }
      return result;
    },
  );
  ipcMain.handle('auth:signInGeminiWeb', async (_e, accountId?: string) => {
    if (!geminiWebService) {
      return {
        ok: false,
        accountId: accountId || 'acct-1',
        message: 'Gemini Chat service is not ready.',
      };
    }
    const accts = store.getAccounts();
    const target =
      (accountId ? accts.accounts.find((a) => a.id === accountId) : null) ??
      accts.accounts.find((a) => a.id === accts.activeAccountId) ??
      accts.accounts[0];
    if (!target) {
      return {
        ok: false,
        accountId: accountId || 'acct-1',
        message: 'No Gemini Chat account profile found.',
      };
    }
    store.setActiveAccount(target.id);
    const res = await geminiWebService.signInAccount(target);
    if (res.ok) {
      store.upsertAccountDetectedInfo(target.id, {
        email: res.email ?? undefined,
        status: 'signed_in',
      });
    }
    emitAuthStateChanged();
    return res;
  });
  ipcMain.handle('gemini:clearRateLimit', (_e, accountId: string) => {
    const res = store.clearRateLimit(accountId);
    emitAuthStateChanged();
    return res;
  });

  // Unified Auth & Role-Based Multi-Account Routing
  ipcMain.handle('auth:getState', () => getUnifiedAuthState());
  ipcMain.handle('auth:updateRouting', (_e, partial: Partial<AccountRoutingConfig>) => {
    const prev = store.getAccountRouting();
    const next = store.updateAccountRouting(partial);
    if (
      next.syncMode === 'synced' &&
      next.executorAccountId &&
      (prev.syncMode !== 'synced' || prev.executorAccountId !== next.executorAccountId)
    ) {
      const switched = store.setActiveAccount(next.executorAccountId);
      if (switched.ok && switched.active) {
        geminiEmbedded?.switchAccount(switched.active);
      }
    }
    emitAuthStateChanged();
    return getUnifiedAuthState();
  });
  ipcMain.handle('auth:signInUnified', async () => {
    if (!unifiedAuth) {
      return { ok: false, email: null, message: 'Window is not ready for sign-in.' };
    }
    agyService.disposeWarmWorkers();
    const res = await unifiedAuth.signInUnified();
    agyService.disposeWarmWorkers();
    if (res.ok) {
      const accts = store.getAccounts();
      const targetId = accts.activeAccountId || accts.accounts[0]?.id;
      if (targetId) {
        store.upsertAccountDetectedInfo(targetId, {
          email: res.email ?? undefined,
          status: 'signed_in',
          agyConnected: true,
        });
        store.setActiveAgyAccount(targetId);
      }
      const health = await agyService.getHealthAndModels(true).catch(() => null);
      if (health) {
        sendToRenderer('gemini:status', resolveUnifiedGeminiStatusFromHealth(health));
      }
      emitAuthStateChanged();
    }
    return res;
  });
  ipcMain.handle(
    'auth:switchUnifiedAccount',
    async (_e, args?: { projectPath?: string | null; recentTurns?: BriefTurnSummary[] }) => {
      if (!unifiedAuth) {
        return {
          ok: false,
          previousEmail: null,
          email: null,
          message: 'Window is not ready for switching accounts.',
        };
      }
      const activeProject = args?.projectPath ?? store.getSettings().workspaceRoot;
      if (activeProject) {
        const before = await agyService.checkLoginStatus().catch(() => ({
          signedIn: false,
          email: null,
        }));
        const git = await getGitSummary(activeProject).catch(() => null);
        projectBriefService.prepareAccountSwitchHandoff(
          activeProject,
          before.email,
          args?.recentTurns,
          git,
        );
      }
      agyService.disposeWarmWorkers();
      const res = await unifiedAuth.switchUnifiedAccount();
      agyService.disposeWarmWorkers();
      if (res.ok) {
        const accts = store.getAccounts();
        const targetId = accts.activeAccountId || accts.accounts[0]?.id;
        if (targetId) {
          store.upsertAccountDetectedInfo(targetId, {
            email: res.email ?? undefined,
            status: 'signed_in',
            agyConnected: true,
          });
          store.setActiveAgyAccount(targetId);
        }
        const health = await agyService.getHealthAndModels(true).catch(() => null);
        if (health) {
          sendToRenderer('gemini:status', resolveUnifiedGeminiStatusFromHealth(health));
        }
        emitAuthStateChanged();
      }
      return res;
    },
  );

  // Project Brief & Rules
  ipcMain.handle('brief:get', async (_e, projectPath: string) => {
    if (!projectPath) return null;
    const git = await getGitSummary(projectPath).catch(() => null);
    const status = await agyService.checkLoginStatus().catch(() => ({ signedIn: false, email: null }));
    return projectBriefService.getOrCreate(projectPath, git, status.email);
  });
  ipcMain.handle('brief:refresh', async (_e, projectPath: string) => {
    if (!projectPath) return null;
    const git = await getGitSummary(projectPath).catch(() => null);
    const status = await agyService.checkLoginStatus().catch(() => ({ signedIn: false, email: null }));
    return projectBriefService.refreshBrief(projectPath, git, status.email);
  });
  ipcMain.handle('brief:saveBrief', (_e, projectPath: string, markdown: string) =>
    projectBriefService.saveBrief(projectPath, markdown),
  );
  ipcMain.handle('brief:saveRules', (_e, projectPath: string, markdown: string) =>
    projectBriefService.saveRules(projectPath, markdown),
  );
  ipcMain.handle('brief:setSyncToFolder', (_e, projectPath: string, enabled: boolean) =>
    projectBriefService.setSyncToFolder(projectPath, enabled),
  );
  ipcMain.handle('brief:recordTurn', async (_e, projectPath: string, summary: BriefTurnSummary) => {
    const status = await agyService.checkLoginStatus().catch(() => ({ signedIn: false, email: null }));
    return projectBriefService.recordCompletedTurn(projectPath, summary, status.email);
  });
  ipcMain.handle('brief:clearHandoffPending', async (_e, projectPath: string) => {
    const status = await agyService.checkLoginStatus().catch(() => ({ signedIn: false, email: null }));
    projectBriefService.clearHandoffPending(projectPath, status.email);
  });

  ipcMain.handle('auth:connectBoth', async (_e, accountId: string) => {
    if (!unifiedAuth) {
      return { ok: false, accountId, message: 'Window is not ready for sign-in.' };
    }
    const { accounts } = store.getAccounts();
    const profile = accounts.find((a) => a.id === accountId);
    if (!profile) {
      return { ok: false, accountId, message: 'Account profile not found.' };
    }
    const res = await unifiedAuth.connectBoth(profile);
    if (res.ok) {
      store.setActiveAgyAccount(profile.id);
      const routing = store.getAccountRouting();
      if (routing.syncMode === 'synced' || !routing.executorAccountId) {
        store.updateAccountRouting({ executorAccountId: profile.id });
      }
      const latestAccts = store.getAccounts();
      const updatedProfile = latestAccts.accounts.find((a) => a.id === profile.id);
      if (updatedProfile && latestAccts.activeAccountId === profile.id) {
        geminiEmbedded?.switchAccount(updatedProfile);
        geminiEmbedded?.reload();
        setTimeout(() => {
          void geminiEmbedded?.refreshModels(profile.id).then((st) => sendToRenderer('gemini:status', st));
        }, 2500);
      }
      emitAuthStateChanged();
    }
    return res;
  });
  ipcMain.handle('auth:connectGeminiOnly', async (_e, accountId: string) => {
    if (!unifiedAuth) {
      return { ok: false, accountId, message: 'Window is not ready for sign-in.' };
    }
    const { accounts } = store.getAccounts();
    const profile = accounts.find((a) => a.id === accountId);
    if (!profile) {
      return { ok: false, accountId, message: 'Account profile not found.' };
    }
    const res = await unifiedAuth.connectGeminiOnly(profile);
    if (res.ok) {
      const latestAccts = store.getAccounts();
      const updatedProfile = latestAccts.accounts.find((a) => a.id === profile.id);
      if (updatedProfile) {
        if (latestAccts.activeAccountId === profile.id) {
          geminiEmbedded?.switchAccount(updatedProfile);
          geminiEmbedded?.reload();
          setTimeout(() => {
            void geminiEmbedded?.refreshModels(profile.id).then((st) => sendToRenderer('gemini:status', st));
          }, 2500);
        }
      }
      emitAuthStateChanged();
    }
    return res;
  });
  ipcMain.handle('auth:connectAgyOnly', async (_e, accountId: string) => {
    if (!unifiedAuth) {
      return { ok: false, accountId, message: 'Window is not ready for sign-in.' };
    }
    const { accounts } = store.getAccounts();
    const profile = accounts.find((a) => a.id === accountId);
    if (!profile) {
      return { ok: false, accountId, message: 'Account profile not found.' };
    }
    const res = await unifiedAuth.connectAgyWithPartition(profile);
    if (res.ok) {
      store.setActiveAgyAccount(profile.id);
      store.updateAccountRouting({ executorAccountId: profile.id });
      emitAuthStateChanged();
    }
    return res;
  });
  ipcMain.handle('auth:markActiveAgyAccount', (_e, accountId: string | null) => {
    store.setActiveAgyAccount(accountId);
    emitAuthStateChanged();
    return getUnifiedAuthState();
  });

  // Chrome/Edge Bridge
  ipcMain.handle('bridge:getStatus', () => bridgeServer?.getStatus());
  ipcMain.handle('bridge:regenerateToken', () => {
    const token = randomBytes(16).toString('hex');
    const updated = store.updateSettings({ bridgeToken: token });
    const dir = prepareUserExtensionDir(updated.bridgePort, token);
    bridgeServer?.setExtensionPath(dir);
    return bridgeServer?.setToken(token);
  });
  ipcMain.handle('bridge:openExtensionFolder', async () => {
    const s = store.getSettings();
    const dir = prepareUserExtensionDir(s.bridgePort, s.bridgeToken);
    bridgeServer?.setExtensionPath(dir);
    await shell.openPath(dir);
  });
  ipcMain.handle('bridge:openBrowserSignIn', async () => {
    const updated = store.updateSettings({ geminiConnector: 'chrome-bridge' });
    geminiEmbedded?.releaseWindows();
    const dir = prepareUserExtensionDir(updated.bridgePort, updated.bridgeToken);
    bridgeServer?.setExtensionPath(dir);
    await shell.openExternal('https://gemini.google.com/app');
    if (bridgeServer) {
      sendToRenderer('bridge:status', bridgeServer.getStatus());
      const st = await bridgeServer.getGeminiStatus();
      sendToRenderer('gemini:status', st);
    }
    return {
      ok: true,
      extensionPath: dir,
      message: 'Opened Gemini in your browser.',
    };
  });
  ipcMain.handle('bridge:injectPrompt', (_e, text: string, autoSubmit: boolean) =>
    bridgeServer
      ? bridgeServer.injectPrompt(text, autoSubmit)
      : { ok: false, message: 'Bridge server is not running.' },
  );
  ipcMain.handle('bridge:selectModel', (_e, modelLabel: string, effort?: GeminiEffort) =>
    bridgeServer
      ? bridgeServer.selectModel(modelLabel, effort ?? store.getSettings().geminiEffort)
      : { ok: false, message: 'Bridge server is not running.' },
  );
  ipcMain.handle('bridge:captureLatest', () =>
    bridgeServer
      ? bridgeServer.captureLatest()
      : { ok: false, markdown: '', message: 'Bridge server is not running.' },
  );

  // Native Windows Gemini.exe Companion
  ipcMain.handle('companion:getStatus', () =>
    companionService
      ? companionService.getStatus()
      : { installed: false, path: null, running: false, clipboardWatch: false },
  );
  ipcMain.handle('companion:launchAndSnap', () =>
    companionService
      ? companionService.launchAndSnap((x, y, width, height) => {
          mainWindow?.setBounds({ x, y, width, height });
        })
      : { ok: false, message: 'Companion service unavailable.' },
  );
  ipcMain.handle('companion:setClipboardWatch', (_e, enabled: boolean) => {
    companionService?.setClipboardWatch(enabled);
    store.updateSettings({ clipboardWatch: enabled });
  });

  // Optional Gemini CLI
  ipcMain.handle('geminiCli:getStatus', () => geminiCliService.getStatus());
  ipcMain.handle(
    'geminiCli:runPrompt',
    (_e, args: { prompt: string; model: string; workspaceRoot?: string | null }) =>
      geminiCliService.runPrompt(args, (chunk) => {
        sendToRenderer('geminiCli:delta', chunk);
      }),
  );
  ipcMain.handle('geminiCli:cancel', () => geminiCliService.cancel());

  // Terminal
  ipcMain.handle('terminal:run', (_e, args: { command: string; workspaceRoot: string }) =>
    terminalService.run(args.command, args.workspaceRoot, (event) => {
      sendToRenderer('terminal:event', event);
    }),
  );
  ipcMain.handle('terminal:cancel', () => terminalService.cancel());
}

app.whenReady().then(() => {
  if (!hasSingleInstanceLock) return;
  store = new TelemetryStore(app.getPath('userData'));
  chatHistory = new ChatHistoryStore(app.getPath('userData'));
  projectBriefService = new ProjectBriefService(app.getPath('userData'));
  cleanupOldAttachments(app.getPath('userData'));
  logEvent('INFO', `TwinPilot v${app.getVersion()} starting (packaged=${app.isPackaged}, hidden=${startHidden})`);
  agyService = new AgyService();
  geminiCliService = new GeminiCliService();
  terminalService = new TerminalService();
  companionService = new GeminiDesktopCompanionService((markdown) => {
    sendToRenderer('companion:clipboardCapture', markdown);
  });
  geminiWebService = new GeminiWebSessionService(app.getPath('userData'), {
    onStatus: (status) => {
      if (store.getSettings().geminiConnector === 'gemini-web') {
        sendToRenderer('gemini:status', status);
      }
    },
    onAccountDetected: (accountId, info) => {
      const changed = store.upsertAccountDetectedInfo(accountId, info);
      if (changed) emitAuthStateChanged();
    },
    onRateLimitHit: async (accountId, reason) => {
      store.markRateLimited(accountId);
      if (!store.getSettings().autoFailoverAccount) {
        emitAuthStateChanged();
        return null;
      }
      const { accounts } = store.getAccounts();
      const next = pickNextAvailableAccount(accounts, accountId);
      if (!next) {
        emitAuthStateChanged();
        return null;
      }
      store.setActiveAccount(next.id);
      emitAuthStateChanged();
      sendToRenderer('bridge:mcpActivity', {
        id: `failover_${Date.now()}`,
        phase: 'started',
        source: 'Auto-Failover',
        model: next.email ?? next.label,
        preview: `Gemini Chat limit hit (${reason}) — switched to ${next.email ?? next.label}`,
        timestamp: Date.now(),
      });
      return next;
    },
  });
  const initialSettings = store.getSettings();
  // Silently prewarm background Gemini Chat ONLY if the active account already signed in previously
  if (initialSettings.geminiConnector === 'gemini-web') {
    setTimeout(() => {
      if (!geminiWebService || isQuitting) return;
      const accts = store.getAccounts();
      const active =
        accts.accounts.find((a) => a.id === accts.activeAccountId) ?? accts.accounts[0];
      if (active && geminiWebService.hasSavedProfile(active.id)) {
        const cur = store.getSettings();
        void geminiWebService.prewarm(active, cur.geminiModel, cur.geminiEffort).catch(() => {});
      }
    }, 600);
  }
  if (initialSettings.clipboardWatch) {
    companionService.setClipboardWatch(true);
  }

  const userExtensionDir = prepareUserExtensionDir(
    initialSettings.bridgePort,
    initialSettings.bridgeToken,
  );
  bridgeServer = new ChromeBridgeServer(
    initialSettings.bridgePort,
    initialSettings.bridgeToken,
    userExtensionDir,
    (status) => sendToRenderer('bridge:status', status),
    (capture) => sendToRenderer('gemini:captured', capture),
    (status) => {
      if (store.getSettings().geminiConnector === 'chrome-bridge') {
        sendToRenderer('gemini:status', status);
      }
    },
  );
  bridgeServer.start();

  rpcServer = new LocalRpcServer(initialSettings.rpcPort || 47822, {
    getVersion: () => app.getVersion(),
    getToken: () => store.getSettings().bridgeToken,
    getConnector: () => store.getSettings().geminiConnector,
    getGeminiStatus: async () => {
      const conn = store.getSettings().geminiConnector;
      if (conn === 'gemini-web' && geminiWebService) {
        const accts = store.getAccounts();
        const active =
          accts.accounts.find((a) => a.id === accts.activeAccountId) ?? accts.accounts[0];
        if (active) {
          return geminiWebService.probeStatus(active, { spawnIfMissing: false });
        }
      }
      if (conn === 'unified-oauth') {
        const health = await agyService.getHealthAndModels(false);
        return resolveUnifiedGeminiStatusFromHealth(health);
      }
      if (conn === 'chrome-bridge' && bridgeServer) {
        return bridgeServer.getGeminiStatus();
      }
      if (geminiEmbedded) return geminiEmbedded.getStatus();
      return {
        connector: conn,
        state: 'disconnected',
        detectedModel: null,
        availableModels: [],
        detail: 'Gemini pane not initialized.',
      };
    },
    getBridgeStatus: () =>
      bridgeServer?.getStatus() ?? {
        running: false,
        port: initialSettings.bridgePort,
        connectedClients: 0,
        token: initialSettings.bridgeToken,
        extensionPath: userExtensionDir,
      },
    selectModel: async (model) => {
      const conn = store.getSettings().geminiConnector;
      store.updateSettings({ geminiModel: model });
      if (conn === 'unified-oauth') {
        return { ok: true, message: `Planner model set to ${model}.` };
      }
      if (conn === 'chrome-bridge' && bridgeServer) {
        return bridgeServer.selectModel(model, store.getSettings().geminiEffort);
      }
      if (geminiEmbedded) {
        const resolved = applyGeminiAccountForModel(model);
        if (resolved.switched) {
          await new Promise((r) => setTimeout(r, 1400));
        }
        return geminiEmbedded.selectModel(model, store.getSettings().geminiEffort);
      }
      return { ok: false, message: 'No active Gemini connector.' };
    },
    newChat: async () => {
      const conn = store.getSettings().geminiConnector;
      if (conn === 'unified-oauth') {
        return { ok: true, message: 'Ready for a fresh planning turn.' };
      }
      if (conn === 'chrome-bridge' && bridgeServer) {
        return bridgeServer.newChat();
      }
      if (conn === 'embedded' && geminiEmbedded) {
        geminiEmbedded.newChat();
        return { ok: true, message: 'Started new Gemini chat.' };
      }
      return { ok: false, message: 'New chat is supported in Unified OAuth, Browser Bridge, and Embedded Gemini modes.' };
    },
    getAccounts: async () => {
      const accts = store.getAccounts();
      const routing = store.getAccountRouting();
      const [agyHealth, liveUsage] = await Promise.all([
        agyService.getHealthAndModels().catch(() => null),
        agyService.getLiveUsage().catch(() => null),
      ]);
      const activeRoot = store.getSettings().workspaceRoot;
      const briefReady = Boolean(activeRoot && projectBriefService.getOrCreate(activeRoot));
      const labelFor = (id: string | null) => {
        if (!id) return null;
        const found = accts.accounts.find((a) => a.id === id);
        return found ? found.email ?? found.label : null;
      };
      return {
        connector: store.getSettings().geminiConnector,
        activeAccountId: accts.activeAccountId,
        accounts: accts.accounts,
        autoFailoverAccount: store.getSettings().autoFailoverAccount,
        routing,
        roleSummary: {
          syncMode: routing.syncMode,
          executor: labelFor(routing.executorAccountId),
          activeAgy: labelFor(routing.activeAgyAccountId),
          Thinking: labelFor(routing.modelAccounts.Thinking) ?? labelFor(accts.activeAccountId),
          Pro: labelFor(routing.modelAccounts.Pro) ?? labelFor(accts.activeAccountId),
          Fast: labelFor(routing.modelAccounts.Fast) ?? labelFor(accts.activeAccountId),
        },
        mismatchedAccountsOk: true,
        projectBriefReady: briefReady,
        liveUsage,
        antigravity: {
          status: agyHealth?.status ?? 'unknown',
          detectedAccount: agyHealth?.detectedAccount || labelFor(routing.activeAgyAccountId) || store.getSettings().agyAccountLabel || null,
          note: 'Unified Google OAuth powers both Gemini planning and Antigravity execution without keeping a browser tab open.',
        },
      };
    },
    switchAccount: async (accountRef) => {
      const { accounts, activeAccountId } = store.getAccounts();
      const key = accountRef.toLowerCase();
      const target =
        key === 'next'
          ? pickNextAvailableAccount(accounts, activeAccountId)
          : accounts.find(
              (a) =>
                a.id.toLowerCase() === key ||
                a.label.toLowerCase() === key ||
                (a.email && a.email.toLowerCase() === key),
            ) ?? null;

      if (!target) {
        return {
          ok: false,
          message:
            key === 'next'
              ? 'No other non-limited signed-in Gemini account available. Add another profile in TwinPilot Settings.'
              : `No Gemini account profile matched "${accountRef}".`,
        };
      }
      store.setActiveAccount(target.id);
      geminiEmbedded?.switchAccount(target);
      return {
        ok: true,
        activeAccountId: target.id,
        message: `Switched Gemini to ${target.email ?? target.label}.`,
      };
    },
    askAndWait: async (args) => {
      const conn = store.getSettings().geminiConnector;
      if (conn === 'unified-oauth') {
        const health = await agyService.getHealthAndModels(false).catch(() => null);
        const resolved = resolveUnifiedPlannerSlug(
          args.model || store.getSettings().geminiModel,
          store.getSettings().geminiEffort,
          health?.models ?? [],
        );
        const res = await agyService.runPlannerPrompt({
          prompt: args.prompt,
          workspaceRoot: store.getSettings().workspaceRoot ?? '',
          model: resolved.slug,
          effort: resolved.effort,
        });
        return {
          ok: res.ok,
          markdown: res.markdown,
          model: resolved.label,
          message: res.error || (res.ok ? 'Completed' : 'Planner error'),
          durationMs: res.durationMs,
        };
      }
      if (conn === 'chrome-bridge' && bridgeServer) {
        return bridgeServer.askAndWait({
          prompt: args.prompt,
          model: args.model,
          thinkingLevel: store.getSettings().geminiEffort,
          newChat: args.newChat,
          timeoutMs: args.timeoutMs,
        });
      }
      if (conn === 'gemini-cli') {
        const start = Date.now();
        const res = await geminiCliService.runPrompt(
          {
            prompt: args.prompt,
            model: args.model || store.getSettings().geminiCliModel,
            workspaceRoot: store.getSettings().workspaceRoot,
          },
          (chunk) => sendToRenderer('geminiCli:delta', chunk),
        );
        return {
          ok: res.ok,
          markdown: res.text,
          model: args.model || store.getSettings().geminiCliModel,
          message: res.error || (res.ok ? 'Completed' : 'Gemini CLI error'),
          durationMs: Date.now() - start,
        };
      }
      if (geminiEmbedded) {
        const modelKey = normalizeGeminiRoleModel(args.model) ?? args.model ?? store.getSettings().geminiModel;
        const resolved = applyGeminiAccountForModel(modelKey);
        if (resolved.switched) {
          await new Promise((r) => setTimeout(r, 1400));
        }
        return geminiEmbedded.askAndWait(args);
      }
      return {
        ok: false,
        markdown: '',
        message: 'TwinPilot Gemini connector is not ready.',
        durationMs: 0,
      };
    },
    recordPrompt: (estimatedTokens, meta) => {
      const model = meta?.model ?? store.getSettings().geminiModel;
      store.recordGeminiPrompt(estimatedTokens, {
        accountId: resolveEffectiveGeminiAccountId(model),
        model,
      });
    },
    onActivity: (event) => {
      sendToRenderer('bridge:mcpActivity', event);
    },
  });
  void rpcServer.start().catch(() => {});

  registerIpcHandlers();
  createSystemTray();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
    else showMainWindow();
  });
});

app.on('before-quit', () => {
  isQuitting = true;
  tray?.destroy();
  tray = null;
  agyService?.disposeWarmWorkers();
  agyService?.cancel();
  terminalService?.cancel();
  geminiCliService?.cancel();
  bridgeServer?.stop();
  rpcServer?.stop();
  companionService?.destroy();
  geminiWebService?.destroy();
  geminiEmbedded?.destroy();
});

app.on('window-all-closed', () => {
  if (isQuitting || !store?.getSettings().closeToTray) {
    if (process.platform !== 'darwin') app.quit();
  }
});
