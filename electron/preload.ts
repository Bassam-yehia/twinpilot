import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type {
  AgyStreamEvent,
  BridgeStatus,
  BriefTurnSummary,
  GeminiCaptureResult,
  GeminiStatus,
  McpActivityEvent,
  TerminalEvent,
  TwinPilotAPI,
  UnifiedAuthState,
} from '../shared/types';

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const handler = (_event: Electron.IpcRendererEvent, payload: T) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

const api: TwinPilotAPI = {
  app: {
    getSettings: () => ipcRenderer.invoke('app:getSettings'),
    updateSettings: (partial) => ipcRenderer.invoke('app:updateSettings', partial),
    getTelemetry: () => ipcRenderer.invoke('app:getTelemetry'),
    resetTelemetry: () => ipcRenderer.invoke('app:resetTelemetry'),
    openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),
    revealPath: (targetPath) => ipcRenderer.invoke('app:revealPath', targetPath),
    copyText: (text) => ipcRenderer.invoke('app:copyText', text),
    getSystemStatus: () => ipcRenderer.invoke('app:getSystemStatus'),
    getPathForFile: (file: File) => {
      try {
        return webUtils.getPathForFile(file) || '';
      } catch {
        return '';
      }
    },
    quitApp: () => ipcRenderer.invoke('app:quitApp'),
  },
  attachments: {
    ingestPaths: (paths, workspaceRoot) =>
      ipcRenderer.invoke('attachments:ingestPaths', paths, workspaceRoot),
    pickFiles: (workspaceRoot) =>
      ipcRenderer.invoke('attachments:pickFiles', workspaceRoot),
    pickFolders: (workspaceRoot) =>
      ipcRenderer.invoke('attachments:pickFolders', workspaceRoot),
  },
  workspace: {
    pickDirectory: () => ipcRenderer.invoke('workspace:pickDirectory'),
    createNew: (args) => ipcRenderer.invoke('workspace:createNew', args),
    listSaved: () => ipcRenderer.invoke('workspace:listSaved'),
    open: (dirPath) => ipcRenderer.invoke('workspace:open', dirPath),
    close: () => ipcRenderer.invoke('workspace:close'),
    togglePin: (dirPath) => ipcRenderer.invoke('workspace:togglePin', dirPath),
    removeSaved: (dirPath) => ipcRenderer.invoke('workspace:removeSaved', dirPath),
    scanTree: (rootDir) => ipcRenderer.invoke('workspace:scanTree', rootDir),
    readFiles: (rootDir, relPaths) => ipcRenderer.invoke('workspace:readFiles', rootDir, relPaths),
    getGitSummary: (rootDir) => ipcRenderer.invoke('workspace:getGitSummary', rootDir),
    parseResponse: (markdown) => ipcRenderer.invoke('workspace:parseResponse', markdown),
    previewApply: (rootDir, blocks) => ipcRenderer.invoke('workspace:previewApply', rootDir, blocks),
    applyBlocks: (rootDir, blocks) => ipcRenderer.invoke('workspace:applyBlocks', rootDir, blocks),
    undoApply: (rootDir, batchId) => ipcRenderer.invoke('workspace:undoApply', rootDir, batchId),
    getUndoHistory: () => ipcRenderer.invoke('workspace:getUndoHistory'),
    packPrompt: (args) => ipcRenderer.invoke('workspace:packPrompt', args),
    autoPackPrompt: (args) => ipcRenderer.invoke('workspace:autoPackPrompt', args),
  },
  capabilities: {
    get: (workspaceRoot, forceRefresh) =>
      ipcRenderer.invoke('capabilities:get', workspaceRoot, forceRefresh),
    inspect: (query, workspaceRoot) =>
      ipcRenderer.invoke('capabilities:inspect', query, workspaceRoot),
  },
  agy: {
    getHealth: (forceRefresh) => ipcRenderer.invoke('agy:getHealth', forceRefresh),
    getUsage: (forceRefresh) => ipcRenderer.invoke('agy:getUsage', forceRefresh),
    fixSettings: () => ipcRenderer.invoke('agy:fixSettings'),
    launchLogin: () => ipcRenderer.invoke('agy:launchLogin'),
    runPrompt: (args) => ipcRenderer.invoke('agy:runPrompt', args),
    runPlannerPrompt: (args) => ipcRenderer.invoke('agy:runPlannerPrompt', args),
    prewarmPlanner: (args) => ipcRenderer.invoke('agy:prewarmPlanner', args),
    prewarmBuilder: (args) => ipcRenderer.invoke('agy:prewarmBuilder', args),
    resetSessionWorkers: (args) => ipcRenderer.invoke('agy:resetSessionWorkers', args),
    cancel: () => ipcRenderer.invoke('agy:cancel'),
    cancelPlanner: () => ipcRenderer.invoke('agy:cancelPlanner'),
    onEvent: (cb) => subscribe<AgyStreamEvent & { runId: string }>('agy:event', cb),
    onPlannerEvent: (cb) =>
      subscribe<AgyStreamEvent & { turnId?: string }>('agy:plannerEvent', cb),
  },
  gemini: {
    setBounds: (bounds) => ipcRenderer.invoke('gemini:setBounds', bounds),
    setOverlayOpen: (open) => ipcRenderer.invoke('gemini:setOverlayOpen', open),
    reload: () => ipcRenderer.invoke('gemini:reload'),
    newChat: () => ipcRenderer.invoke('gemini:newChat'),
    goHome: () => ipcRenderer.invoke('gemini:goHome'),
    openDevTools: () => ipcRenderer.invoke('gemini:openDevTools'),
    openWorkerWindow: () => ipcRenderer.invoke('gemini:openWorkerWindow'),
    getStatus: () => ipcRenderer.invoke('gemini:getStatus'),
    refreshModels: () => ipcRenderer.invoke('gemini:refreshModels'),
    injectPrompt: (text, autoSubmit) => ipcRenderer.invoke('gemini:injectPrompt', text, autoSubmit),
    selectModel: (modelLabel, effort) => ipcRenderer.invoke('gemini:selectModel', modelLabel, effort),
    captureLatest: () => ipcRenderer.invoke('gemini:captureLatest'),
    setAutoWatch: (enabled) => ipcRenderer.invoke('gemini:setAutoWatch', enabled),
    listAccounts: () => ipcRenderer.invoke('gemini:listAccounts'),
    addAccount: (label) => ipcRenderer.invoke('gemini:addAccount', label),
    removeAccount: (accountId) => ipcRenderer.invoke('gemini:removeAccount', accountId),
    switchAccount: (accountId) => ipcRenderer.invoke('gemini:switchAccount', accountId),
    clearRateLimit: (accountId) => ipcRenderer.invoke('gemini:clearRateLimit', accountId),
    getBrowserInfo: () => ipcRenderer.invoke('gemini:getBrowserInfo'),
    runWebPrompt: (args) => ipcRenderer.invoke('gemini:runWebPrompt', args),
    cancelWebPrompt: () => ipcRenderer.invoke('gemini:cancelWebPrompt'),
    onWebEvent: (cb) =>
      subscribe<AgyStreamEvent & { turnId?: string }>('gemini:webEvent', cb),
    onStatus: (cb) => subscribe<GeminiStatus>('gemini:status', cb),
    onCaptured: (cb) => subscribe<GeminiCaptureResult>('gemini:captured', cb),
  },
  bridge: {
    getStatus: () => ipcRenderer.invoke('bridge:getStatus'),
    regenerateToken: () => ipcRenderer.invoke('bridge:regenerateToken'),
    openExtensionFolder: () => ipcRenderer.invoke('bridge:openExtensionFolder'),
    openBrowserSignIn: () => ipcRenderer.invoke('bridge:openBrowserSignIn'),
    injectPrompt: (text, autoSubmit) => ipcRenderer.invoke('bridge:injectPrompt', text, autoSubmit),
    selectModel: (modelLabel, effort) => ipcRenderer.invoke('bridge:selectModel', modelLabel, effort),
    captureLatest: () => ipcRenderer.invoke('bridge:captureLatest'),
    onStatus: (cb) => subscribe<BridgeStatus>('bridge:status', cb),
    onMcpActivity: (cb) => subscribe<McpActivityEvent>('bridge:mcpActivity', cb),
  },
  companion: {
    getStatus: () => ipcRenderer.invoke('companion:getStatus'),
    launchAndSnap: () => ipcRenderer.invoke('companion:launchAndSnap'),
    setClipboardWatch: (enabled) => ipcRenderer.invoke('companion:setClipboardWatch', enabled),
    onClipboardCapture: (cb) => subscribe<string>('companion:clipboardCapture', cb),
  },
  geminiCli: {
    getStatus: () => ipcRenderer.invoke('geminiCli:getStatus'),
    runPrompt: (args) => ipcRenderer.invoke('geminiCli:runPrompt', args),
    cancel: () => ipcRenderer.invoke('geminiCli:cancel'),
    onDelta: (cb) =>
      subscribe<{ stream: 'stdout' | 'stderr' | 'done'; text: string }>('geminiCli:delta', cb),
  },
  auth: {
    getState: () => ipcRenderer.invoke('auth:getState'),
    updateRouting: (partial) => ipcRenderer.invoke('auth:updateRouting', partial),
    signInGeminiWeb: (accountId) => ipcRenderer.invoke('auth:signInGeminiWeb', accountId),
    signInUnified: () => ipcRenderer.invoke('auth:signInUnified'),
    switchUnifiedAccount: (args) => ipcRenderer.invoke('auth:switchUnifiedAccount', args),
    connectBoth: (accountId) => ipcRenderer.invoke('auth:connectBoth', accountId),
    connectGeminiOnly: (accountId) => ipcRenderer.invoke('auth:connectGeminiOnly', accountId),
    connectAgyOnly: (accountId) => ipcRenderer.invoke('auth:connectAgyOnly', accountId),
    markActiveAgyAccount: (accountId) => ipcRenderer.invoke('auth:markActiveAgyAccount', accountId),
    onStateChanged: (cb) => subscribe<UnifiedAuthState>('auth:stateChanged', cb),
  },
  brief: {
    get: (projectPath) => ipcRenderer.invoke('brief:get', projectPath),
    refresh: (projectPath) => ipcRenderer.invoke('brief:refresh', projectPath),
    saveBrief: (projectPath, markdown) => ipcRenderer.invoke('brief:saveBrief', projectPath, markdown),
    saveRules: (projectPath, markdown) => ipcRenderer.invoke('brief:saveRules', projectPath, markdown),
    setSyncToFolder: (projectPath, enabled) => ipcRenderer.invoke('brief:setSyncToFolder', projectPath, enabled),
    recordTurn: (projectPath, summary: BriefTurnSummary) => ipcRenderer.invoke('brief:recordTurn', projectPath, summary),
    clearHandoffPending: (projectPath) => ipcRenderer.invoke('brief:clearHandoffPending', projectPath),
  },
  history: {
    list: (opts) => ipcRenderer.invoke('history:list', opts),
    get: (sessionId) => ipcRenderer.invoke('history:get', sessionId),
    save: (session) => ipcRenderer.invoke('history:save', session),
    rename: (sessionId, title) => ipcRenderer.invoke('history:rename', sessionId, title),
    delete: (sessionId) => ipcRenderer.invoke('history:delete', sessionId),
  },
  terminal: {
    run: (args) => ipcRenderer.invoke('terminal:run', args),
    cancel: () => ipcRenderer.invoke('terminal:cancel'),
    onEvent: (cb) => subscribe<TerminalEvent>('terminal:event', cb),
  },
};

contextBridge.exposeInMainWorld('twinpilot', api);
