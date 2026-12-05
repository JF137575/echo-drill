import React, { useState } from 'react';
import { X, Trash2, Layers, BookMarked } from 'lucide-react';
import { CorpusSentence, WeaknessItem } from '../types';

interface BankDrawerProps {
  open: boolean;
  onClose: () => void;
  weaknesses: WeaknessItem[];
  corpus: CorpusSentence[];
  onDeleteWeakness: (normalized: string) => void;
  onDeleteCorpus: (id: string) => void;
}

export const BankDrawer: React.FC<BankDrawerProps> = ({
  open,
  onClose,
  weaknesses,
  corpus,
  onDeleteWeakness,
  onDeleteCorpus,
}) => {
  const [tab, setTab] = useState<'weakness' | 'corpus'>('weakness');

  if (!open) return null;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-6"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl max-h-[82vh] rounded-xl bg-[#14161B] border border-white/[0.09] shadow-[0_20px_60px_rgba(0,0,0,0.6)] flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-white/[0.07] flex items-center justify-between">
          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#0D0E11] border border-white/[0.07]">
            <button
              type="button"
              onClick={() => setTab('weakness')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12.5px] font-medium transition-colors cursor-pointer ${
                tab === 'weakness'
                  ? 'bg-[#21242D] text-zinc-100'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Layers className={`w-3.5 h-3.5 ${tab === 'weakness' ? 'text-emerald-400' : 'text-zinc-500'}`} />
              <span>强化库</span>
              <span className="text-[11px] font-mono tabular-nums text-zinc-500">{weaknesses.length}</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('corpus')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12.5px] font-medium transition-colors cursor-pointer ${
                tab === 'corpus'
                  ? 'bg-[#21242D] text-zinc-100'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <BookMarked className={`w-3.5 h-3.5 ${tab === 'corpus' ? 'text-emerald-400' : 'text-zinc-500'}`} />
              <span>语料库</span>
              <span className="text-[11px] font-mono tabular-nums text-zinc-500">{corpus.length}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.06] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {tab === 'weakness' ? (
            weaknesses.length === 0 ? (
              <div className="py-16 text-center text-[13px] text-zinc-500">
                暂无记录。在「读句模式」中标出未听清的单词或词组后会显示在这里。
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {weaknesses.map((w) => (
                  <div
                    key={w.normalized}
                    className="group rounded-lg bg-[#0D0E11] border border-white/[0.07] hover:border-white/[0.13] p-3.5 flex flex-col gap-2.5 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-[14.5px] font-medium text-zinc-100">{w.text}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                              w.unit_type === 'phrase'
                                ? 'bg-emerald-500/10 text-emerald-300 border border-emerald-500/20'
                                : 'bg-white/[0.05] text-zinc-400'
                            }`}
                          >
                            {w.unit_type === 'phrase' ? 'phr.' : 'word'}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center gap-2.5 text-[11px] text-zinc-500 tabular-nums">
                          <span>见 {w.total_seen}</span>
                          <span>错 {w.total_missed}</span>
                          {w.consecutive_correct > 0 && (
                            <span className="text-emerald-400/90">
                              连胜 {w.consecutive_correct}
                            </span>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => onDeleteWeakness(w.normalized)}
                        title="移出强化库"
                        className="opacity-0 group-hover:opacity-100 p-1.5 rounded-md text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 transition-all cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {/* Accuracy bar */}
                    <div className="flex items-center gap-2.5">
                      <div className="flex-1 h-1 rounded-full bg-white/[0.06] overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            w.accuracy >= 100
                              ? 'bg-emerald-400'
                              : w.accuracy >= 50
                              ? 'bg-emerald-500/75'
                              : 'bg-amber-400/80'
                          }`}
                          style={{ width: `${w.accuracy}%` }}
                        />
                      </div>
                      <span className="text-[11px] font-mono tabular-nums text-zinc-400 w-9 text-right">
                        {w.accuracy}%
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : corpus.length === 0 ? (
            <div className="py-16 text-center text-[13px] text-zinc-500">
              语料库为空。完成「读句模式」练习后，句子会自动归档于此。
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              <div className="rounded-lg bg-[#0D0E11] border border-white/[0.07] px-3.5 py-2.5 text-[12px] text-zinc-400 leading-relaxed">
                已归档句子会在「造句模式」下用于校准句长难度与避重参考。
              </div>
              {corpus.map((s) => (
                <div
                  key={s.id}
                  className="group rounded-lg bg-[#0D0E11] border border-white/[0.07] px-4 py-3 flex items-start justify-between gap-4"
                >
                  <div className="flex-1 min-w-0">
                    <p className="text-[13.5px] text-zinc-200 leading-relaxed select-text">
                      {s.text}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {s.units
                        .filter((u) => !u.isPunctuation && u.unit_type === 'phrase')
                        .map((u) => (
                          <span
                            key={u.id}
                            className="px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/20 text-[11px] text-emerald-300/90"
                          >
                            {u.surface} · {u.meaning}
                          </span>
                        ))}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteCorpus(s.id)}
                    title="删除语料"
                    className="opacity-0 group-hover:opacity-100 p-1.5 rounded-md text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 transition-all cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
