import React, { useState } from 'react';
import { ArrowRight, FilePlus2 } from 'lucide-react';
import type { DifficultyLevel } from '../types';
import { MaterialGeneratorModal } from './MaterialGeneratorModal';

interface ReadingIntakeProps {
  difficulty: DifficultyLevel;
  onDifficultyChange: (difficulty: DifficultyLevel) => void;
  rawText: string;
  onRawTextChange: (val: string) => void;
  onStart: (sentences: string[]) => void;
  isLoading: boolean;
  loadingText?: string;
  weaknessCount: number;
  onOpenPromptSettings: () => void;
}

const SAMPLE_SENTENCES = [
  'You want me to enslave my friend for a bunch of aliens I never met?',
  "I'm afraid not, we have to put new safety measures in place before Friday.",
  'It turned out to be much simpler than we thought in the middle of the project.',
  'Let me go over the numbers one more time so we can figure out what went wrong.',
].join('\n');

export const ReadingIntake: React.FC<ReadingIntakeProps> = ({
  difficulty,
  onDifficultyChange,
  rawText,
  onRawTextChange,
  onStart,
  isLoading,
  loadingText,
  weaknessCount,
  onOpenPromptSettings,
}) => {
  const setRawText = onRawTextChange;
  const [generatorOpen, setGeneratorOpen] = useState(false);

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
      <div className="w-full max-w-2xl rounded-xl bg-[#14161B] border border-white/[0.08] p-6">
        <div className="flex items-start justify-between gap-4 mb-4">
          <div>
            <h2 className="text-[16px] font-semibold text-zinc-100 tracking-tight">
              导入待练句子
            </h2>
            <p className="text-[12.5px] text-zinc-400 mt-1">
              每行一句英文，支持 <code className="text-emerald-300/90 font-mono">W:</code> /{' '}
              <code className="text-sky-300/90 font-mono">M:</code> 区分男女声（前缀不朗读）。
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setGeneratorOpen(true)}
              disabled={isLoading}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/18 border border-emerald-500/25 text-[12px] text-emerald-300 transition-colors cursor-pointer disabled:opacity-50"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              生成材料
            </button>
            <button
              type="button"
              onClick={() => setRawText(SAMPLE_SENTENCES)}
              disabled={isLoading}
              className="px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[12px] text-zinc-300 transition-colors cursor-pointer disabled:opacity-50"
            >
              填入示例
            </button>
          </div>
        </div>

        <textarea
          value={rawText}
          onChange={(e) => setRawText(e.target.value)}
          disabled={isLoading}
          placeholder={`句子 1\n句子 2\n句子 3`}
          rows={8}
          className="w-full rounded-lg bg-[#0D0E11] border border-white/[0.08] focus:border-emerald-500/50 focus:outline-none px-3.5 py-3 text-[13.5px] leading-relaxed text-zinc-100 placeholder:text-zinc-600 resize-none font-mono select-text transition-colors"
        />

        <div className="mt-4 flex items-center justify-between gap-4">
          <div className="text-[12px] text-zinc-500 tabular-nums">
            {isLoading ? (
              <span className="text-emerald-400">
                {loadingText || '正在解析词组并准备语音…'}
              </span>
            ) : (
              <span>已识别 {lines.length} 句</span>
            )}
          </div>

          <button
            type="button"
            onClick={handleSubmit}
            disabled={lines.length === 0 || isLoading}
            className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:bg-zinc-800 disabled:text-zinc-500 text-[#07130E] font-medium text-[13px] transition-colors cursor-pointer disabled:cursor-not-allowed"
          >
            <span>{isLoading ? '准备中…' : '开始练习'}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <MaterialGeneratorModal
        open={generatorOpen}
        mode="reading"
        difficulty={difficulty}
        onDifficultyChange={onDifficultyChange}
        weaknessCount={weaknessCount}
        onClose={() => setGeneratorOpen(false)}
        onGenerated={(text) => setRawText(text)}
        onOpenPromptSettings={onOpenPromptSettings}
      />
    </div>
  );
};
