import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Repeat,
  Headphones,
  Database,
  Settings,
  Minus,
  Square,
  Copy,
  X,
} from 'lucide-react';

export type AppMode = 'reading' | 'synthesis' | 'exam';

interface TopBarProps {
  mode: AppMode;
  onModeChange: (mode: AppMode) => void;
  onModeDoubleClick: (mode: AppMode) => void;
  onOpenBank: () => void;
  onOpenSettings: () => void;
  weaknessCount: number;
  readingProgress?: { current: number; total: number } | null;
  ollamaOnline: boolean | null;
}

export const TopBar: React.FC<TopBarProps> = ({
  mode,
  onModeChange,
  onModeDoubleClick,
  onOpenBank,
  onOpenSettings,
  weaknessCount,
  readingProgress,
  ollamaOnline,
}) => {
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    void window.echoAPI.window.isMaximized().then(setIsMaximized).catch(() => undefined);
    return window.echoAPI.window.onMaximizedChange(setIsMaximized);
  }, []);

  const pct =
    readingProgress && readingProgress.total > 0
      ? Math.min(100, Math.round((readingProgress.current / readingProgress.total) * 100))
      : 0;

  return (
    <header className="titlebar-drag w-full shrink-0 border-b border-white/[0.06] bg-[#0D0E11] select-none">
      <div className="flex items-center justify-between gap-2 py-2.5 pl-3 pr-2 sm:gap-4 sm:pl-4 sm:pr-3">
        {/* Left: Brand + Mode Switcher */}
        <div className="flex items-center gap-2 sm:gap-4">
          <div className="flex items-center gap-2 pr-1">
            <div className="w-6.5 h-6.5 rounded-md bg-[#14161B] border border-white/[0.08] flex items-center justify-center gap-[2px]">
              <span className="w-[2px] h-1.5 bg-zinc-500 rounded-full" />
              <span className="w-[2px] h-3 bg-emerald-400 rounded-full" />
              <span className="w-[2px] h-2 bg-zinc-300 rounded-full" />
            </div>
            <span className="hidden text-[13px] font-semibold tracking-tight text-zinc-100 md:inline">
              EchoDrill
            </span>
          </div>

          <nav className="titlebar-no-drag flex items-center p-0.5 rounded-lg bg-[#14161B] border border-white/[0.07]">
            <button
              type="button"
              onClick={() => onModeChange('reading')}
              onDoubleClick={() => onModeDoubleClick('reading')}
              title="双击回到读句初始界面（保留原输入）"
              className={`flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1 text-[12.5px] font-medium transition-colors sm:px-3 ${
                mode === 'reading'
                  ? 'bg-[#21242D] text-zinc-100'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <BookOpen className={`hidden size-3.5 sm:block ${mode === 'reading' ? 'text-emerald-400' : 'text-zinc-500'}`} />
              读句模式
            </button>
            <button
              type="button"
              onClick={() => onModeChange('synthesis')}
              onDoubleClick={() => onModeDoubleClick('synthesis')}
              title="双击回到造句初始配置界面"
              className={`flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1 text-[12.5px] font-medium transition-colors sm:px-3 ${
                mode === 'synthesis'
                  ? 'bg-[#21242D] text-zinc-100'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Repeat className={`hidden size-3.5 sm:block ${mode === 'synthesis' ? 'text-emerald-400' : 'text-zinc-500'}`} />
              造句模式
            </button>
            <button
              type="button"
              onClick={() => onModeChange('exam')}
              onDoubleClick={() => onModeDoubleClick('exam')}
              title="双击回到实战初始界面（保留原输入）"
              className={`flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1 text-[12.5px] font-medium transition-colors sm:px-3 ${
                mode === 'exam'
                  ? 'bg-[#21242D] text-zinc-100'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Headphones className={`hidden size-3.5 sm:block ${mode === 'exam' ? 'text-emerald-400' : 'text-zinc-500'}`} />
              实战模式
            </button>
          </nav>
        </div>

        {/* Right: Ollama status + Bank + Settings + Window Controls */}
        <div className="titlebar-no-drag flex shrink-0 items-center gap-1.5 sm:gap-2">
          {ollamaOnline !== null && (
            <button
              type="button"
              onClick={onOpenSettings}
              title={
                ollamaOnline
                  ? 'Ollama 运行中（点击进入设置可手动停止）'
                  : 'Ollama 已停止（点击进入设置可启动）'
              }
              className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#14161B] hover:bg-[#1B1E25] border border-white/[0.07] text-[12px] text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  ollamaOnline ? 'bg-emerald-400' : 'bg-zinc-600'
                }`}
              />
              <span className="hidden whitespace-nowrap md:inline">{ollamaOnline ? 'Ollama 运行中' : 'Ollama 未启动'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenBank}
            aria-label={`词库，${weaknessCount} 项`}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#14161B] hover:bg-[#1B1E25] border border-white/[0.07] text-[12.5px] text-zinc-300 transition-colors cursor-pointer"
          >
            <Database className="w-3.5 h-3.5 text-zinc-500" />
            <span className="hidden sm:inline">词库</span>
            <span className="ml-0.5 px-1.5 py-0.5 rounded bg-white/[0.06] text-[11px] font-mono tabular-nums text-zinc-300 leading-none">
              {weaknessCount}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="设置"
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#14161B] hover:bg-[#1B1E25] border border-white/[0.07] text-[12.5px] text-zinc-300 transition-colors cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5 text-zinc-500" />
            <span className="hidden sm:inline">设置</span>
          </button>

          <span className="w-px h-4 bg-white/[0.08] mx-1" />

          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => void window.echoAPI.window.minimize()}
              title="最小化"
              className="w-7 h-7 rounded-md flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.07] transition-colors cursor-pointer"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void window.echoAPI.window.toggleMaximize()}
              title={isMaximized ? '还原窗口' : '最大化'}
              className="w-7 h-7 rounded-md flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.07] transition-colors cursor-pointer"
            >
              {isMaximized ? (
                <Copy className="w-3 h-3" />
              ) : (
                <Square className="w-3 h-3" />
              )}
            </button>
            <button
              type="button"
              onClick={() => void window.echoAPI.window.close()}
              title="关闭"
              className="w-7 h-7 rounded-md flex items-center justify-center text-zinc-400 hover:text-white hover:bg-rose-500/85 transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Slim Progress Strip */}
      {(mode === 'reading' || mode === 'synthesis') &&
        readingProgress &&
        readingProgress.total > 0 && (
        <div className="px-4 pb-2 flex items-center gap-3">
          <div className="flex-1 h-[3px] rounded-full bg-white/[0.06] overflow-hidden">
            <div
              className="h-full rounded-full bg-emerald-500/85 transition-all duration-300 ease-out"
              style={{ width: `${pct}%` }}
            />
          </div>
          <span className="text-[11px] font-mono text-zinc-500 tabular-nums shrink-0">
            {readingProgress.current} / {readingProgress.total}
          </span>
        </div>
      )}
    </header>
  );
};
