import React from 'react';
import { BookOpen, Sparkles, Headphones, Database, Settings } from 'lucide-react';

export type AppMode = 'reading' | 'synthesis' | 'exam';

interface TopBarProps {
  mode: AppMode;
  onModeChange: (mode: AppMode) => void;
  onOpenBank: () => void;
  onOpenSettings: () => void;
  weaknessCount: number;
  readingProgress?: { current: number; total: number } | null;
  ollamaOnline: boolean | null;
}

export const TopBar: React.FC<TopBarProps> = ({
  mode,
  onModeChange,
  onOpenBank,
  onOpenSettings,
  weaknessCount,
  readingProgress,
  ollamaOnline,
}) => {
  const pct =
    readingProgress && readingProgress.total > 0
      ? Math.min(100, Math.round((readingProgress.current / readingProgress.total) * 100))
      : 0;

  return (
    <header className="w-full px-6 pt-5 pb-3 flex flex-col gap-3 shrink-0">
      <div className="flex items-center justify-between gap-4">
        {/* Left: Brand + Mode Switcher */}
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2.5 pr-2">
            {/* Minimalist waveform + silence dot emblem inspired by monochrome editorial aesthetic */}
            <div className="w-8 h-8 rounded-xl bg-[#16181D] border border-white/[0.07] flex items-center justify-center gap-[2.5px]">
              <span className="w-[2px] h-2 bg-zinc-400 rounded-full" />
              <span className="w-[2px] h-3.5 bg-emerald-400 rounded-full" />
              <span className="w-[2px] h-2.5 bg-zinc-300 rounded-full" />
              <span className="w-[3px] h-[3px] bg-zinc-500 rounded-full ml-0.5" />
            </div>
            <div className="leading-tight">
              <div className="text-[13px] font-semibold tracking-wide text-zinc-100">
                EchoDrill
              </div>
              <div className="text-[10px] tracking-[0.14em] text-zinc-500 uppercase">
                Voice · Silence
              </div>
            </div>
          </div>

          <nav className="flex items-center p-1 rounded-2xl bg-[#16181D] border border-white/[0.06]">
            <button
              type="button"
              onClick={() => onModeChange('reading')}
              className={`flex items-center gap-2 px-4 py-1.5 rounded-xl text-[13px] font-medium transition-all duration-200 cursor-pointer ${
                mode === 'reading'
                  ? 'bg-[#22262F] text-zinc-100 shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              读句模式
            </button>
            <button
              type="button"
              onClick={() => onModeChange('synthesis')}
              className={`flex items-center gap-2 px-4 py-1.5 rounded-xl text-[13px] font-medium transition-all duration-200 cursor-pointer ${
                mode === 'synthesis'
                  ? 'bg-[#22262F] text-emerald-300 shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              造句模式
            </button>
            <button
              type="button"
              onClick={() => onModeChange('exam')}
              className={`flex items-center gap-2 px-4 py-1.5 rounded-xl text-[13px] font-medium transition-all duration-200 cursor-pointer ${
                mode === 'exam'
                  ? 'bg-[#22262F] text-emerald-300 shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Headphones className="w-3.5 h-3.5" />
              实战模式
            </button>
          </nav>
        </div>

        {/* Right: AI status pill + Bank + Settings */}
        <div className="flex items-center gap-2.5">
          {ollamaOnline !== null && (
            <button
              type="button"
              onClick={onOpenSettings}
              title={
                ollamaOnline
                  ? '本地 AI 运行中（点击进入设置可手动停止）'
                  : '本地 AI 已停止（点击进入设置可一键启动）'
              }
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#16181D] hover:bg-[#1E2129] border border-white/[0.06] text-[12px] text-zinc-400 transition-colors cursor-pointer"
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  ollamaOnline
                    ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]'
                    : 'bg-zinc-500'
                }`}
              />
              <span>{ollamaOnline ? '本地 AI 就绪' : '本地 AI 已停止'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenBank}
            className="flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-[#16181D] hover:bg-[#1E2129] border border-white/[0.06] text-[13px] text-zinc-300 transition-colors cursor-pointer"
          >
            <Database className="w-3.5 h-3.5 text-zinc-400" />
            <span>词库</span>
            <span className="px-1.5 py-0.5 rounded-lg bg-white/[0.06] text-[11px] font-mono text-zinc-300">
              {weaknessCount}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#16181D] hover:bg-[#1E2129] border border-white/[0.06] text-[13px] text-zinc-300 transition-colors cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5 text-zinc-400" />
            <span>设置</span>
          </button>
        </div>
      </div>

      {/* Progress Bar (Reading Mode, or Synthesis Mode when custom finite count is chosen) */}
      {(mode === 'reading' || mode === 'synthesis') &&
        readingProgress &&
        readingProgress.total > 0 && (
        <div className="flex items-center gap-3 pt-0.5">
          <div className="flex-1 h-2 rounded-full bg-[#16181D] border border-white/[0.04] overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-emerald-500/70 to-emerald-400 transition-all duration-300 ease-out"
              style={{ width: `${pct}%` }}
            />
          </div>
          <span className="text-[12px] font-mono text-zinc-400 tabular-nums shrink-0">
            {readingProgress.current} / {readingProgress.total}
          </span>
        </div>
      )}
    </header>
  );
};
