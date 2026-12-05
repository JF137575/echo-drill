import React, { useState } from 'react';
import { ArrowRight, Sparkles } from 'lucide-react';

interface ReadingIntakeProps {
  onStart: (sentences: string[]) => void;
  isLoading: boolean;
  loadingText?: string;
}

const SAMPLE_SENTENCES = [
  'You want me to enslave my friend for a bunch of aliens I never met?',
  "I'm afraid not, we have to put new safety measures in place before Friday.",
  'It turned out to be much simpler than we thought in the middle of the project.',
  'Let me go over the numbers one more time so we can figure out what went wrong.',
].join('\n');

export const ReadingIntake: React.FC<ReadingIntakeProps> = ({
  onStart,
  isLoading,
  loadingText,
}) => {
  const [rawText, setRawText] = useState('');

  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && l !== '$');

  const handleSubmit = () => {
    if (lines.length === 0 || isLoading) return;
    onStart(lines);
  };

  return (
    <div className="flex-1 flex items-center justify-center px-6 py-4">
      <div className="w-full max-w-2xl rounded-[20px] bg-[#16181D] border border-white/[0.06] p-7 shadow-2xl shadow-black/40">
        <div className="flex items-start justify-between gap-4 mb-5">
          <div>
            <h2 className="text-[18px] font-semibold text-zinc-100 tracking-tight">
              导入待练句子
            </h2>
            <p className="text-[13px] text-zinc-400 mt-1">
              每行输入一句英文，支持 <code className="text-emerald-300/90 font-mono">W:</code> /{' '}
              <code className="text-sky-300/90 font-mono">M:</code> 角色音色自动识别（不读前缀），自动完成智能词组切分与语音预加载。
            </p>
          </div>
          <button
            type="button"
            onClick={() => setRawText(SAMPLE_SENTENCES)}
            disabled={isLoading}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.06] text-[12px] text-zinc-300 transition-colors cursor-pointer shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5 text-emerald-400/80" />
            填入示例
          </button>
        </div>

        <textarea
          value={rawText}
          onChange={(e) => setRawText(e.target.value)}
          disabled={isLoading}
          placeholder={`句子 1\n句子 2\n句子 3`}
          rows={8}
          className="w-full rounded-2xl bg-[#0D0E11] border border-white/[0.07] focus:border-emerald-500/40 focus:outline-none px-4 py-3.5 text-[14px] leading-relaxed text-zinc-100 placeholder:text-zinc-600 resize-none font-mono select-text transition-colors"
        />

        <div className="mt-5 flex items-center justify-between gap-4">
          <div className="text-[12px] text-zinc-500">
            {isLoading ? (
              <span className="text-emerald-400/90 animate-pulse">
                {loadingText || '正在解析智能词组并预加载语音…'}
              </span>
            ) : (
              <span>已识别 {lines.length} 句有效英文</span>
            )}
          </div>

          <button
            type="button"
            onClick={handleSubmit}
            disabled={lines.length === 0 || isLoading}
            className="flex items-center gap-2 px-5 py-2.5 rounded-2xl bg-emerald-500/90 hover:bg-emerald-400 disabled:bg-zinc-800 disabled:text-zinc-500 text-[#09110D] font-semibold text-[13px] transition-all cursor-pointer disabled:cursor-not-allowed shadow-[0_0_20px_rgba(16,185,129,0.2)] disabled:shadow-none"
          >
            <span>{isLoading ? '准备中…' : '开始盲听训练'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
