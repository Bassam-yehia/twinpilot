import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Blocks,
  FileText,
  Plug,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { useStudio } from '../store/useStudioStore';

type CapTab = 'mcp' | 'skills' | 'rules' | 'plugins';

export const CapabilitiesDrawer: React.FC = () => {
  const {
    capabilities,
    capabilitiesDrawerOpen,
    setCapabilitiesDrawerOpen,
    refreshCapabilities,
  } = useStudio();

  const [tab, setTab] = useState<CapTab>('mcp');
  const [query, setQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const q = query.trim().toLowerCase();

  const mcpServers = useMemo(() => {
    const list = (capabilities?.mcpServers ?? []).filter(
      (s) => s.name.toLowerCase() !== 'twinpilot-gemini',
    );
    if (!q) return list;
    return list.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.tools.some((t) => t.toLowerCase().includes(q)) ||
        (s.pluginName ?? '').toLowerCase().includes(q),
    );
  }, [capabilities?.mcpServers, q]);

  const skills = useMemo(() => {
    const list = capabilities?.skills ?? [];
    if (!q) return list;
    return list.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.source.toLowerCase().includes(q),
    );
  }, [capabilities?.skills, q]);

  const rules = useMemo(() => {
    const list = capabilities?.rules ?? [];
    if (!q) return list;
    return list.filter(
      (r) =>
        r.title.toLowerCase().includes(q) ||
        r.filePath.toLowerCase().includes(q) ||
        r.headings.some((h) => h.toLowerCase().includes(q)),
    );
  }, [capabilities?.rules, q]);

  const plugins = useMemo(() => {
    const list = capabilities?.plugins ?? [];
    if (!q) return list;
    return list.filter((p) => p.name.toLowerCase().includes(q));
  }, [capabilities?.plugins, q]);

  if (!capabilitiesDrawerOpen) return null;

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshCapabilities(true);
    } finally {
      setRefreshing(false);
    }
  };

  const totalMcp = (capabilities?.mcpServers ?? []).filter(
    (s) => s.name.toLowerCase() !== 'twinpilot-gemini',
  ).length;
  const totalSkills = capabilities?.skills.length ?? 0;
  const totalRules = capabilities?.rules.length ?? 0;
  const totalPlugins = capabilities?.plugins.length ?? 0;

  return (
    <div
      className="fixed inset-x-0 bottom-0 top-[44px] z-50 flex justify-end bg-black/55"
      onClick={(e) => {
        if (e.target === e.currentTarget) setCapabilitiesDrawerOpen(false);
      }}
    >
      <div className="w-[520px] max-w-[95vw] h-full bg-[#121518] border-l border-[#262C35] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between h-12 px-4 border-b border-[#262C35] bg-[#171B20] shrink-0">
          <div className="min-w-0">
            <h2 className="text-[14px] font-semibold text-[#E6E9EE]">
              Antigravity Capabilities
            </h2>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={refreshing}
              onClick={() => void handleRefresh()}
              className="flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-[#1E232A] border border-[#262C35] hover:border-[#323A46] disabled:opacity-50 text-[11.5px] text-[#E6E9EE] cursor-pointer"
            >
              <RefreshCw size={11.5} className={refreshing ? 'animate-spin' : ''} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={() => setCapabilitiesDrawerOpen(false)}
              aria-label="Close Antigravity Capabilities"
              className="w-7 h-7 flex items-center justify-center rounded text-[#9AA4B2] hover:text-[#E6E9EE] hover:bg-[#1E232A] cursor-pointer"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 flex flex-col p-4 gap-3 overflow-hidden">
          <p className="text-[12px] text-[#8E98A8] leading-snug shrink-0">
            Automatically shared with Gemini Planner so it knows what MCP servers, skills, and rules Antigravity can use on this computer.
          </p>

          {/* Search */}
          <div className="relative shrink-0">
            <Search
              size={13}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#6E7887] pointer-events-none"
            />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter MCP servers, skills, rules..."
              className="w-full h-8 pl-8 pr-7 rounded-lg bg-[#171B20] border border-[#262C35] focus:border-[#3B82F6] focus:outline-none text-[12.5px] text-[#E6E9EE] placeholder:text-[#6E7887]"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear filter"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#7F8A9A] hover:text-[#E6E9EE] cursor-pointer"
              >
                <X size={12} />
              </button>
            )}
          </div>

          {/* Tabs */}
          <div className="grid grid-cols-4 bg-[#0E1012] border border-[#262C35] rounded-lg p-0.5 text-[11.5px] shrink-0">
            {(
              [
                { id: 'mcp', label: `MCP (${totalMcp})` },
                { id: 'skills', label: `Skills (${totalSkills})` },
                { id: 'rules', label: `Rules (${totalRules})` },
                { id: 'plugins', label: `Plugins (${totalPlugins})` },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`h-7 rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  tab === item.id
                    ? 'bg-[#252B34] text-[#E6E9EE]'
                    : 'text-[#8E98A8] hover:text-[#E6E9EE]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {/* List Body */}
          <div className="flex-1 min-h-0 overflow-y-auto space-y-2 pr-0.5">
            {tab === 'mcp' &&
              (mcpServers.length === 0 ? (
                <div className="py-10 text-center text-[12.5px] text-[#7F8A9A]">
                  No matching MCP servers found.
                </div>
              ) : (
                mcpServers.map((server) => (
                  <div
                    key={server.name}
                    className="rounded-lg bg-[#171B20] border border-[#262C35] p-3 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Plug size={13} className="text-[#3B82F6] shrink-0" />
                        <span className="text-[13px] font-medium text-[#E6E9EE] truncate">
                          {server.name}
                        </span>
                      </div>
                      <span className="text-[11px] font-mono-code text-[#8E98A8] tabular-nums shrink-0">
                        {server.toolCount > 0 ? `${server.toolCount} tools` : server.source}
                      </span>
                    </div>
                    {server.tools.length > 0 && (
                      <div className="font-mono-code text-[11px] text-[#8E98A8] leading-relaxed">
                        {server.tools.slice(0, 10).join(', ')}
                        {server.tools.length > 10 ? `, +${server.tools.length - 10} more` : ''}
                      </div>
                    )}
                  </div>
                ))
              ))}

            {tab === 'skills' &&
              (skills.length === 0 ? (
                <div className="py-10 text-center text-[12.5px] text-[#7F8A9A]">
                  No matching skills found.
                </div>
              ) : (
                skills.map((skill) => (
                  <div
                    key={skill.id}
                    className="rounded-lg bg-[#171B20] border border-[#262C35] p-3 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <BookOpen size={13} className="text-[#9AA4B2] shrink-0" />
                        <span className="text-[12.5px] font-medium text-[#E6E9EE] truncate">
                          {skill.name}
                        </span>
                      </div>
                      <span className="text-[10.5px] text-[#7F8A9A] capitalize shrink-0">
                        {skill.source}
                        {skill.pluginName ? ` · ${skill.pluginName}` : ''}
                      </span>
                    </div>
                    <p className="text-[11.5px] text-[#8E98A8] leading-snug">
                      {skill.description}
                    </p>
                  </div>
                ))
              ))}

            {tab === 'rules' &&
              (rules.length === 0 ? (
                <div className="py-10 text-center text-[12.5px] text-[#7F8A9A]">
                  No rule files discovered yet.
                </div>
              ) : (
                rules.map((rule) => (
                  <div
                    key={rule.id}
                    className="rounded-lg bg-[#171B20] border border-[#262C35] p-3 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <FileText size={13} className="text-[#9AA4B2] shrink-0" />
                        <span className="text-[12.5px] font-medium text-[#E6E9EE] truncate">
                          {rule.title}
                        </span>
                      </div>
                      <span className="text-[10.5px] text-[#7F8A9A] capitalize shrink-0">
                        {rule.source}
                      </span>
                    </div>
                    {rule.headings.length > 0 && (
                      <div className="text-[11px] text-[#8E98A8] leading-snug">
                        {rule.headings.slice(0, 6).join(' · ')}
                      </div>
                    )}
                    <div
                      className="text-[10.5px] font-mono-code text-[#6E7887] truncate"
                      title={rule.filePath}
                    >
                      {rule.filePath}
                    </div>
                  </div>
                ))
              ))}

            {tab === 'plugins' &&
              (plugins.length === 0 ? (
                <div className="py-10 text-center text-[12.5px] text-[#7F8A9A]">
                  No installed plugins found.
                </div>
              ) : (
                plugins.map((plugin) => (
                  <div
                    key={plugin.name}
                    className="rounded-lg bg-[#171B20] border border-[#262C35] p-3 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Blocks size={13} className="text-[#9AA4B2] shrink-0" />
                      <div className="min-w-0">
                        <div className="text-[12.5px] font-medium text-[#E6E9EE] truncate">
                          {plugin.name}
                        </div>
                        {plugin.version && (
                          <div className="text-[10.5px] font-mono-code text-[#6E7887]">
                            v{plugin.version}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="text-[11px] text-[#8E98A8] shrink-0 tabular-nums">
                      {plugin.skillCount} skills · {plugin.mcpCount} MCP
                    </div>
                  </div>
                ))
              ))}
          </div>
        </div>
      </div>
    </div>
  );
};
