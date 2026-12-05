import React, { useState } from 'react';
import { X, Trash2, Flame, Layers, BookMarked } from 'lucide-react';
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
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-6"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl max-h-[82vh] rounded-[20px] bg-[#16181D] border border-white/[0.08] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-white/[0.06] flex items-center justify-between">
          <div className="flex items-center gap-2 p-1 rounded-2xl bg-[#0D0E11] border border-white/[0.05]">
            <button
              type="button"
              onClick={() => setTab('weakness')}
              className={`flex items-center gap-2 px-4 py-1.5 rounded-xl text-[13px] font-medium transition-colors cursor-pointer ${
                tab === 'weakness'
                  ? 'bg-[#22262F] text-emerald-300'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>错词与词组强化库 ({weaknesses.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('corpus')}
              className={`flex items-center gap-2 px-4 py-1.5 rounded-xl text-[13px] font-medium transition-colors cursor-pointer ${
                tab === 'corpus'
                  ? 'bg-[#22262F] text-zinc-100'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <BookMarked className="w-3.5 h-3.5" />
              <span>语料记忆库 ({corpus.length})</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.06] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6">
          {tab === 'weakness' ? (
            weaknesses.length === 0 ? (
              <div className="py-16 text-center text-[13px] text-zinc-500">
                暂无错词或词组。请先在“读句模式”中标记未听清的单词或词组。
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {weaknesses.map((w) => (
                  <div
                    key={w.normalized}
                    className="group rounded-2xl bg-[#0D0E11] border border-white/[0.06] hover:border-white/[0.12] p-4 flex flex-col gap-3 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-[15px] font-medium text-zinc-100">{w.text}</span>
                          <span
                            className={`px-2 py-0.5 rounded-lg text-[10px] font-mono ${
                              w.unit_type === 'phrase'
                                ? 'bg-emerald-500/12 text-emerald-300 border border-emerald-500/20'
                                : 'bg-white/[0.05] text-zinc-400'
                            }`}
                          >
                            {w.unit_type === 'phrase' ? 'phr.' : 'word'}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center gap-3 text-[11px] text-zinc-500">
                          <span>见 {w.total_seen} 次</span>
                          <span>错 {w.total_missed} 次</span>
                          {w.consecutive_correct > 0 && (
                            <span className="flex items-center gap-0.5 text-emerald-400/90">
                              <Flame className="w-3 h-3" />
                              连胜 {w.consecutive_correct}
                            </span>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => onDeleteWeakness(w.normalized)}
                        title="移出强化库"
                        className="opacity-0 group-hover:opacity-100 p-1.5 rounded-xl text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 transition-all cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {/* Accuracy bar */}
                    <div className="flex items-center gap-2.5">
                      <div className="flex-1 h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            w.accuracy >= 100
                              ? 'bg-emerald-400'
                              : w.accuracy >= 50
                              ? 'bg-emerald-500/75'
                              : 'bg-amber-400/75'
                          }`}
                          style={{ width: `${w.accuracy}%` }}
                        />
                      </div>
                      <span className="text-[11px] font-mono text-zinc-400 w-9 text-right">
                        {w.accuracy}%
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : corpus.length === 0 ? (
            <div className="py-16 text-center text-[13px] text-zinc-500">
              语料记忆库为空。完成“读句模式”练习后，句子会自动归档于此。
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="rounded-2xl bg-emerald-500/[0.06] border border-emerald-500/15 px-4 py-3 text-[12px] text-zinc-400 leading-relaxed">
                <span className="text-emerald-300 font-medium">语料记忆库的作用：</span>
                自动归档你在「读句模式」中完成的所有句子。在「造句模式」下，本地 AI 会自动读取这里的句子来校准你的平均句长与难度，并将旧句子作为“避重参考”，防止靠背原句猜词。
              </div>
              {corpus.map((s) => (
                <div
                  key={s.id}
                  className="group rounded-2xl bg-[#0D0E11] border border-white/[0.06] p-4 flex items-start justify-between gap-4"
                >
                  <div className="flex-1 min-w-0">
                    <p className="text-[14px] text-zinc-200 leading-relaxed select-text">
                      {s.text}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {s.units
                        .filter((u) => !u.isPunctuation && u.unit_type === 'phrase')
                        .map((u) => (
                          <span
                            key={u.id}
                            className="px-2 py-0.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-[11px] text-emerald-300/90"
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
                    className="opacity-0 group-hover:opacity-100 p-1.5 rounded-xl text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 transition-all cursor-pointer shrink-0"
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
