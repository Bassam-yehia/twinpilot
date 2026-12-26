import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FileCode2,
  Folder,
  FolderOpen,
  Search,
  X,
} from 'lucide-react';
import type { FileTreeNode } from '../../shared/types';
import { useStudio } from '../store/useStudioStore';

/**
 * Optional slide-over drawer. Hidden by default because TwinPilot selects
 * relevant files automatically for every prompt. Open only to inspect or pin files.
 */
export const FilesDrawer: React.FC = () => {
  const {
    settings,
    fileTree,
    pinnedFiles,
    autoAttachEnabled,
    lastAutoContext,
    filesDrawerOpen,
    setFilesDrawerOpen,
    setAutoAttachEnabled,
    togglePinnedFile,
    togglePinnedFolder,
    clearPinnedFiles,
    pickWorkspace,
  } = useStudio();

  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());

  const filteredTree = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return fileTree;
    function filter(nodes: FileTreeNode[]): FileTreeNode[] {
      const out: FileTreeNode[] = [];
      for (const n of nodes) {
        if (n.isDirectory) {
          const kids = filter(n.children ?? []);
          if (kids.length > 0 || n.name.toLowerCase().includes(q)) {
            out.push({ ...n, children: kids });
          }
        } else if (n.path.toLowerCase().includes(q)) {
          out.push(n);
        }
      }
      return out;
    }
    return filter(fileTree);
  }, [fileTree, query]);

  if (!filesDrawerOpen) return null;

  const toggleDir = (relPath: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(relPath)) next.delete(relPath);
      else next.add(relPath);
      return next;
    });
  };

  const collectSubtreeFiles = (node: FileTreeNode, out: string[] = []): string[] => {
    if (node.isDirectory && node.children) {
      for (const child of node.children) collectSubtreeFiles(child, out);
    } else if (!node.isDirectory) {
      out.push(node.path);
    }
    return out;
  };

  const renderNodes = (nodes: FileTreeNode[], depth: number) =>
    nodes.map((node) => {
      const isExpanded = expanded.has(node.path) || Boolean(query.trim());
      if (node.isDirectory) {
        const subFiles = collectSubtreeFiles(node);
        const pinnedCount = subFiles.filter((f) => pinnedFiles.includes(f)).length;
        const allPinned = subFiles.length > 0 && pinnedCount === subFiles.length;
        const somePinned = pinnedCount > 0 && !allPinned;
        return (
          <div key={node.path}>
            <div
              style={{ paddingLeft: `${8 + depth * 12}px` }}
              className={`flex items-center gap-1.5 w-full h-[26px] pr-2 text-left text-[12px] ${
                allPinned
                  ? 'bg-[#3B82F6]/10 text-[#E6E9EE]'
                  : 'text-[#9AA4B2] hover:bg-[#1E232A] hover:text-[#E6E9EE]'
              }`}
            >
              {subFiles.length > 0 && (
                <input
                  type="checkbox"
                  checked={allPinned}
                  ref={(el) => {
                    if (el) el.indeterminate = somePinned;
                  }}
                  title={allPinned ? 'Unpin folder' : 'Pin all files in this folder'}
                  onChange={() => togglePinnedFolder(node.path)}
                  className="w-3.5 h-3.5 shrink-0 cursor-pointer"
                />
              )}
              <button
                type="button"
                onClick={() => toggleDir(node.path)}
                className="flex items-center gap-1.5 flex-1 min-w-0 h-full text-left cursor-pointer"
              >
                {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                {isExpanded ? (
                  <FolderOpen size={13} className="text-[#7F8A9A] shrink-0" />
                ) : (
                  <Folder size={13} className="text-[#7F8A9A] shrink-0" />
                )}
                <span className="truncate">{node.name}</span>
              </button>
            </div>
            {isExpanded && node.children && renderNodes(node.children, depth + 1)}
          </div>
        );
      }

      const pinned = pinnedFiles.includes(node.path);
      return (
        <label
          key={node.path}
          style={{ paddingLeft: `${10 + depth * 12}px` }}
          className={`flex items-center gap-2 w-full h-[26px] pr-2 text-[12px] cursor-pointer ${
            pinned ? 'bg-[#3B82F6]/12 text-[#E6E9EE]' : 'text-[#C4CBD6] hover:bg-[#1E232A]'
          }`}
        >
          <input
            type="checkbox"
            checked={pinned}
            onChange={() => togglePinnedFile(node.path)}
            className="w-3.5 h-3.5 shrink-0 cursor-pointer"
          />
          <FileCode2 size={12} className="text-[#7F8A9A] shrink-0" />
          <span className="truncate font-mono-code text-[11px]">{node.name}</span>
        </label>
      );
    });

  return (
    <div
      className="fixed inset-x-0 bottom-0 top-[44px] z-50 flex justify-end bg-black/55"
      onClick={(e) => {
        if (e.target === e.currentTarget) setFilesDrawerOpen(false);
      }}
    >
      <div className="w-[360px] max-w-[92vw] h-full bg-[#121518] border-l border-[#262C35] flex flex-col">
        <div className="flex items-center justify-between h-12 px-4 border-b border-[#262C35] bg-[#171B20] shrink-0">
          <h2 className="text-[14px] font-semibold text-[#E6E9EE]">Project Files</h2>
          <button
            type="button"
            onClick={() => setFilesDrawerOpen(false)}
            className="w-7 h-7 flex items-center justify-center rounded text-[#9AA4B2] hover:text-[#E6E9EE] hover:bg-[#1E232A] cursor-pointer"
          >
            <X size={15} />
          </button>
        </div>

        <div className="p-3 border-b border-[#262C35] space-y-2.5 shrink-0">
          <label className="flex items-center justify-between gap-2 text-[12px] text-[#E6E9EE] cursor-pointer">
            <span>Auto-pick relevant files per prompt</span>
            <input
              type="checkbox"
              checked={autoAttachEnabled}
              onChange={(e) => setAutoAttachEnabled(e.target.checked)}
            />
          </label>
          <p className="text-[11px] text-[#8E98A8] leading-snug">
            TwinPilot picks relevant files automatically. Pin files below only if you want them included in every message.
          </p>

          {lastAutoContext && lastAutoContext.scores.length > 0 && (
            <div className="border border-[#262C35] rounded p-2 bg-[#171B20] space-y-1">
              <div className="text-[11px] font-medium text-[#9AA4B2]">
                Last auto-picked ({lastAutoContext.scores.length})
              </div>
              {lastAutoContext.scores.map((s) => (
                <div key={s.path} className="flex justify-between gap-2 text-[11px]">
                  <span className="font-mono-code text-[#E6E9EE] truncate">{s.path}</span>
                  <span className="text-[#7F8A9A] shrink-0">{s.reason}</span>
                </div>
              ))}
            </div>
          )}

          <div className="relative">
            <Search
              size={12}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#7F8A9A] pointer-events-none"
            />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search to pin files..."
              className="w-full h-7 pl-7 pr-2 rounded bg-[#171B20] border border-[#262C35] text-[12px] text-[#E6E9EE] placeholder:text-[#6E7887]"
            />
          </div>

          {pinnedFiles.length > 0 && (
            <button
              type="button"
              onClick={clearPinnedFiles}
              className="text-[11px] text-[#93C5FD] hover:underline cursor-pointer"
            >
              Clear {pinnedFiles.length} pinned file(s)
            </button>
          )}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto py-1">
          {!settings.workspaceRoot ? (
            <div className="p-5 text-center space-y-2.5">
              <p className="text-[12px] text-[#9AA4B2]">Open a workspace folder first.</p>
              <button
                type="button"
                onClick={() => void pickWorkspace()}
                className="h-7 px-3 rounded bg-[#3B82F6] text-white text-[12px] font-medium cursor-pointer"
              >
                Open Folder
              </button>
            </div>
          ) : filteredTree.length === 0 ? (
            <p className="px-4 py-4 text-[12px] text-[#7F8A9A]">No matching files.</p>
          ) : (
            renderNodes(filteredTree, 0)
          )}
        </div>
      </div>
    </div>
  );
};
