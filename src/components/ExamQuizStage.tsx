import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  RotateCcw,
  Eye,
  EyeOff,
  Check,
  X,
  ChevronLeft,
  ChevronRight,
  Volume2,
  FilePlus2,
  CheckCircle2,
  PencilLine,
  LayoutList,
  Maximize2,
  Subtitles,
} from 'lucide-react';
import { EXAM_OPTION_KEYS, type ExamOptionKey, type ExamQuestion } from '../types';
import { soundEngine } from '../utils/sound';
import { AudioRhythmOrb } from './AudioRhythmOrb';
import { LiveSubtitle } from './LiveSubtitle';
import type { DictionaryLookupHandler } from './DictionaryLookup';
import type { ExamLine, ExamPhase, ExamSection } from './ExamMode';

interface ExamQuizStageProps {
  sections: ExamSection[];
  questions: ExamQuestion[];
  sectionIdx: number;
  lineIdx: number;
  phase: ExamPhase;
  isPaused: boolean;
  isSpeakingAudio: boolean;
  countdownLabel: string;
  countdownProgress: number | null;
  playbackShortcut: string;
  hasExamVoice: boolean;
  rewindShortcut: string;
  analyserRef: React.MutableRefObject<AnalyserNode | null>;
  audioRef: React.MutableRefObject<HTMLAudioElement | null>;
  showTranscript: boolean;
  isInputBlocked: boolean;
  onDictionaryLookup?: DictionaryLookupHandler;
  previewLineId: string | null;
  onToggleTranscript: () => void;
  onTogglePlayPause: () => void;
  onSkipSectionK: () => void;
  onPlaySection: (secIdx: number) => void;
  onPlaySingleLine: (line: ExamLine) => void;
  onPauseAudio: () => void;
  onResetPlayback: () => void;
  onBackToEdit: () => void;
  onAbandon: () => void;
  onOpenGenerator: () => void;
}

function inferSectionLabel(sec: ExamSection): string {
  const hasSpeakers = sec.lines.some((l) => l.speaker === 'W' || l.speaker === 'M');
  if (!hasSpeakers) return '独白';
  return sec.lines.length <= 4 ? '短对话' : '长对话';
}

function renderHighlightedLine(text: string, evidences: string[]): React.ReactNode {
  if (evidences.length === 0) return text;
  const lower = text.toLowerCase();
  for (const rawEv of evidences) {
    const ev = rawEv.trim();
    if (ev.length < 8) continue;
    const idx = lower.indexOf(ev.toLowerCase());
    if (idx !== -1) {
      return (
        <>
          {text.slice(0, idx)}
          <mark className="bg-emerald-500/18 text-emerald-200 rounded px-1 py-0.5">
            {text.slice(idx, idx + ev.length)}
          </mark>
          {text.slice(idx + ev.length)}
        </>
      );
    }
  }
  return text;
}

export const ExamQuizStage: React.FC<ExamQuizStageProps> = ({
  sections,
  questions,
  sectionIdx,
  lineIdx,
  phase,
  isPaused,
  isSpeakingAudio,
  countdownLabel,
  countdownProgress,
  playbackShortcut,
  hasExamVoice,
  rewindShortcut,
  analyserRef,
  audioRef,
  showTranscript,
  isInputBlocked,
  onDictionaryLookup,
  previewLineId,
  onToggleTranscript,
  onTogglePlayPause,
  onPlaySection,
  onPlaySingleLine,
  onPauseAudio,
  onResetPlayback,
  onBackToEdit,
  onAbandon,
  onOpenGenerator,
}) => {
  const [answers, setAnswers] = useState<Record<string, ExamOptionKey>>({});
  const [eliminated, setEliminated] = useState<Record<string, boolean>>({});
  const [showSubtitle, setShowSubtitle] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [viewMode, setViewMode] = useState<'focus' | 'all'>('focus');
  const [viewedSectionIdx, setViewedSectionIdx] = useState(0);
  const [followAudio, setFollowAudio] = useState(true);
  const [focusedQuestionId, setFocusedQuestionId] = useState<string | null>(
    questions[0]?.id ?? null
  );
  const [wrongOnly, setWrongOnly] = useState(false);

  const scrollAreaRef = useRef<HTMLDivElement | null>(null);
  const sectionNodeRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const previousAudioViewRef = useRef({ sectionIdx, viewMode });
  const isAudioActive = phase !== 'ready' && phase !== 'finished';

  // Reset local quiz state when a brand-new question set is loaded
  const questionSignature = useMemo(
    () => questions.map((q) => q.id).join('|'),
    [questions]
  );

  useEffect(() => {
    setAnswers({});
    setEliminated({});
    setSubmitted(false);
    setWrongOnly(false);
    setViewedSectionIdx(0);
    setFollowAudio(true);
    setFocusedQuestionId(questions[0]?.id ?? null);
  }, [questionSignature]); // eslint-disable-line react-hooks/exhaustive-deps

  // Group questions by sectionIndex
  const questionsBySection = useMemo(() => {
    const map = new Map<number, ExamQuestion[]>();
    for (let i = 0; i < sections.length; i++) {
      map.set(i, []);
    }
    for (const q of questions) {
      const targetIdx = Math.max(0, Math.min(sections.length - 1, q.sectionIndex));
      const list = map.get(targetIdx) || [];
      list.push(q);
      map.set(targetIdx, list);
    }
    return map;
  }, [sections.length, questions]);

  // Keep the current question position through playback changes within a section.
  useEffect(() => {
    const previous = previousAudioViewRef.current;
    previousAudioViewRef.current = { sectionIdx, viewMode };
    if (!followAudio || submitted || !isAudioActive) return;
    if (previous.sectionIdx === sectionIdx && previous.viewMode === viewMode && viewedSectionIdx === sectionIdx) return;

    setViewedSectionIdx(sectionIdx);
    const secQuestions = questionsBySection.get(sectionIdx) || [];
    if (secQuestions.length > 0) {
      setFocusedQuestionId(secQuestions[0].id);
    }
    if (viewMode === 'focus' && scrollAreaRef.current) {
      scrollAreaRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (viewMode === 'all') {
      sectionNodeRefs.current[sectionIdx]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [sectionIdx, followAudio, submitted, isAudioActive, viewMode, viewedSectionIdx, questionsBySection]);

  const currentSection = sections[sectionIdx] || sections[0];
  const currentLine = currentSection?.lines[lineIdx];
  const activeSpeaker = currentLine?.speaker ?? 'default';
  const isSpeakingAnything = (isSpeakingAudio && !isPaused) || Boolean(previewLineId);

  const progressPct = Math.round(
    ((sectionIdx + (phase === 'finished' ? 1 : 0)) / Math.max(1, sections.length)) * 100
  );

  const answeredCount = useMemo(
    () => questions.filter((q) => Boolean(answers[q.id])).length,
    [questions, answers]
  );

  const stats = useMemo(() => {
    let correct = 0;
    let wrong = 0;
    for (const q of questions) {
      if (answers[q.id] === q.answer) correct++;
      else wrong++;
    }
    const accuracy = questions.length > 0 ? Math.round((correct / questions.length) * 100) : 0;
    return { correct, wrong, total: questions.length, accuracy };
  }, [questions, answers]);

  const visibleQuestions = useMemo(() => {
    if (viewMode === 'focus' && !submitted) {
      return questionsBySection.get(viewedSectionIdx) || [];
    }
    return submitted && wrongOnly
      ? questions.filter((q) => answers[q.id] !== q.answer)
      : questions;
  }, [viewMode, viewedSectionIdx, questionsBySection, questions, submitted, wrongOnly, answers]);

  const handleSelectOption = (q: ExamQuestion, key: ExamOptionKey) => {
    if (submitted) return;
    setAnswers((prev) => ({ ...prev, [q.id]: key }));
    // Clear strikethrough if user selects a previously eliminated option
    const elimKey = `${q.id}:${key}`;
    setEliminated((prev) => (prev[elimKey] ? { ...prev, [elimKey]: false } : prev));
    setFocusedQuestionId(q.id);
    soundEngine.playSelect();

    // Auto-advance keyboard focus to next question in the same section
    const secQs = questionsBySection.get(q.sectionIndex) || [];
    const idxInSec = secQs.findIndex((item) => item.id === q.id);
    if (idxInSec !== -1 && idxInSec + 1 < secQs.length) {
      setFocusedQuestionId(secQs[idxInSec + 1].id);
    }
  };

  const handleToggleEliminate = (e: React.MouseEvent, q: ExamQuestion, key: ExamOptionKey) => {
    e.preventDefault();
    e.stopPropagation();
    if (submitted) return;
    const elimKey = `${q.id}:${key}`;
    setEliminated((prev) => ({ ...prev, [elimKey]: !prev[elimKey] }));
  };

  const handleJumpToSection = (targetIdx: number, questionId?: string) => {
    const clamped = Math.max(0, Math.min(sections.length - 1, targetIdx));
    setViewedSectionIdx(clamped);
    if (phase !== 'ready' && phase !== 'finished') {
      setFollowAudio(clamped === sectionIdx);
    }
    if (questionId) {
      setFocusedQuestionId(questionId);
    } else {
      const firstQ = (questionsBySection.get(clamped) || [])[0];
      if (firstQ) setFocusedQuestionId(firstQ.id);
    }
    if (viewMode === 'all' || submitted) {
      sectionNodeRefs.current[clamped]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (scrollAreaRef.current) {
      scrollAreaRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleSubmitExam = () => {
    if (submitted) return;
    if (phase !== 'ready' && phase !== 'finished' && !isPaused) {
      onPauseAudio();
    }
    setSubmitted(true);
    setWrongOnly(false);
    soundEngine.playComplete();
    if (scrollAreaRef.current) {
      scrollAreaRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleRedoExam = () => {
    onResetPlayback();
    setAnswers({});
    setEliminated({});
    setSubmitted(false);
    setWrongOnly(false);
    setViewMode('focus');
    setViewedSectionIdx(0);
    setFollowAudio(true);
    setFocusedQuestionId(questions[0]?.id ?? null);
    if (scrollAreaRef.current) {
      scrollAreaRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  // Keyboard shortcuts for immersive answering: A/B/C or 1/2/3, ArrowUp/ArrowDown, V (toggle focus/all)
  useEffect(() => {
    if (isInputBlocked || submitted) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.repeat) return;

      const keyLower = e.key.toLowerCase();
      if (keyLower === 'v') {
        e.preventDefault();
        setViewMode((prev) => (prev === 'focus' ? 'all' : 'focus'));
        return;
      }
      if (keyLower === 't') {
        e.preventDefault();
        setShowSubtitle((prev) => !prev);
        return;
      }

      const list = visibleQuestions;
      if (list.length === 0) return;

      const currentFocusIdx = Math.max(
        0,
        list.findIndex((q) => q.id === focusedQuestionId)
      );
      const activeQ = list[currentFocusIdx] || list[0];

      if (keyLower === 'a' || e.key === '1') {
        e.preventDefault();
        handleSelectOption(activeQ, 'A');
        return;
      }
      if (keyLower === 'b' || e.key === '2') {
        e.preventDefault();
        handleSelectOption(activeQ, 'B');
        return;
      }
      if (keyLower === 'c' || e.key === '3') {
        e.preventDefault();
        handleSelectOption(activeQ, 'C');
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        const next = list[(currentFocusIdx + 1) % list.length];
        if (next) setFocusedQuestionId(next.id);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        const prev = list[(currentFocusIdx - 1 + list.length) % list.length];
        if (prev) setFocusedQuestionId(prev.id);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isInputBlocked, submitted, visibleQuestions, focusedQuestionId]); // eslint-disable-line react-hooks/exhaustive-deps

  const orbStatusLine = (() => {
    if (!hasExamVoice) return '请先在设置中启用音色';
    if (phase === 'ready') return `先浏览题干 · 按 ${playbackShortcut} 或点击上方开始`;
    if (phase === 'finished') return '音频播放完毕 · 可核对后交卷';
    if (isPaused) return countdownLabel || `已暂停 · 按 ${playbackShortcut} 继续`;
    if (countdownLabel) return countdownLabel;
    if (phase === 'playing') {
      if (activeSpeaker === 'W') return 'W · 女声朗读中';
      if (activeSpeaker === 'M') return 'M · 男声朗读中';
      return '朗读中';
    }
    return '播放中';
  })();

  // =========================================================================
  // POST-SUBMISSION REVIEW VIEW
  // =========================================================================
  if (submitted) {
    const reviewSectionIndices = sections
      .map((s) => s.index)
      .filter((idx) =>
        wrongOnly
          ? (questionsBySection.get(idx) || []).some((q) => answers[q.id] !== q.answer)
          : true
      );

    return (
      <div className="flex-1 flex flex-col items-center overflow-hidden">
        {/* Top Score & Action Bar */}
        <div className="w-full max-w-4xl px-6 pt-4 pb-3 shrink-0">
          <div className="rounded-xl bg-[#14161B] border border-white/[0.08] px-5 py-3.5 flex items-center justify-between gap-4 flex-wrap">
            <div className="flex items-center gap-4">
              <div className="flex items-baseline gap-1.5 font-mono tabular-nums">
                <span className="text-[24px] font-semibold text-emerald-400">{stats.correct}</span>
                <span className="text-[14px] text-zinc-500">/ {stats.total}</span>
              </div>
              <div className="h-5 w-px bg-white/[0.08]" />
              <div className="text-[13px] text-zinc-300 tabular-nums">
                正确率 <span className="font-mono text-zinc-100">{stats.accuracy}%</span>
                {stats.wrong > 0 ? (
                  <span className="text-zinc-500 ml-2.5">错题 / 未答 {stats.wrong} 道</span>
                ) : (
                  <span className="text-emerald-400 ml-2.5">全部正确</span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2">
              {stats.wrong > 0 && (
                <button
                  type="button"
                  onClick={() => setWrongOnly((v) => !v)}
                  className={`px-3 py-1.5 rounded-lg border text-[12px] transition-colors cursor-pointer ${
                    wrongOnly
                      ? 'bg-rose-500/12 border-rose-500/35 text-rose-300'
                      : 'bg-white/[0.04] hover:bg-white/[0.08] border-white/[0.08] text-zinc-300'
                  }`}
                >
                  {wrongOnly ? '查看全部' : `只看错题 (${stats.wrong})`}
                </button>
              )}
              <button
                type="button"
                onClick={handleRedoExam}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[12px] text-zinc-300 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5 text-zinc-400" />
                <span>重做本卷</span>
              </button>
              <button
                type="button"
                onClick={onBackToEdit}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[12px] text-zinc-300 transition-colors cursor-pointer"
              >
                <PencilLine className="w-3.5 h-3.5 text-zinc-400" />
                <span>编辑试卷</span>
              </button>
              <button
                type="button"
                onClick={onOpenGenerator}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#07130E] font-medium text-[12px] transition-colors cursor-pointer"
              >
                <FilePlus2 className="w-3.5 h-3.5" />
                <span>再生成一套</span>
              </button>
            </div>
          </div>

          {/* Grading overview chips */}
          <div className="mt-2.5 flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {questions.map((q) => {
              const ok = answers[q.id] === q.answer;
              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => handleJumpToSection(q.sectionIndex, q.id)}
                  className={`min-w-[26px] h-[24px] px-1.5 rounded-md text-[11.5px] font-mono tabular-nums border transition-colors cursor-pointer shrink-0 ${
                    ok
                      ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-300'
                      : 'bg-rose-500/12 border-rose-500/35 text-rose-300'
                  }`}
                >
                  {q.number}
                </button>
              );
            })}
          </div>
        </div>

        {/* Review Content */}
        <div
          ref={scrollAreaRef}
          className="flex-1 w-full max-w-4xl px-6 pb-8 pt-2 overflow-y-auto space-y-10"
        >
          {reviewSectionIndices.map((sIdx) => {
            const sec = sections[sIdx];
            if (!sec) return null;
            const secQuestions = questionsBySection.get(sIdx) || [];
            const shownQs = wrongOnly
              ? secQuestions.filter((q) => answers[q.id] !== q.answer)
              : secQuestions;
            const secEvidences = secQuestions.map((q) => q.evidence || '').filter(Boolean);

            return (
              <section
                key={sIdx}
                ref={(el) => {
                  sectionNodeRefs.current[sIdx] = el as HTMLDivElement | null;
                }}
                className="space-y-6"
              >
                <div className="flex items-center justify-between pb-2.5 border-b border-white/[0.07]">
                  <div className="flex items-center gap-2.5">
                    <span className="font-mono text-[12px] font-semibold tracking-wider text-zinc-200">
                      TEXT {sIdx + 1}
                    </span>
                    <span className="text-[12px] text-zinc-500">{inferSectionLabel(sec)}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onPlaySection(sIdx)}
                    className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.07] text-[11.5px] text-zinc-300 transition-colors cursor-pointer"
                  >
                    <Play className="w-3 h-3 text-zinc-400" />
                    <span>重播本段</span>
                  </button>
                </div>

                <div className="space-y-7">
                  {shownQs.map((q) => {
                    const selected = answers[q.id];
                    const isCorrect = selected === q.answer;

                    return (
                      <div key={q.id}>
                        <div className="flex items-baseline gap-2.5 text-[17.5px] leading-relaxed text-zinc-100 font-medium select-text">
                          <span className="font-mono text-[14px] text-zinc-500 tabular-nums shrink-0">
                            {q.number}.
                          </span>
                          <span>{q.question}</span>
                        </div>

                        <div className="mt-3 space-y-2">
                          {EXAM_OPTION_KEYS.map((key, optIdx) => {
                            const isChosen = selected === key;
                            const isAnswerKey = q.answer === key;

                            let rowStyle =
                              'bg-[#121419] border-white/[0.05] text-zinc-500 opacity-65';
                            let badgeStyle =
                              'bg-white/[0.03] text-zinc-600 border border-white/[0.06]';

                            if (isAnswerKey) {
                              rowStyle =
                                'bg-emerald-500/10 border-emerald-500/45 text-emerald-50 opacity-100';
                              badgeStyle =
                                'bg-emerald-500 text-[#07130E] font-semibold border border-emerald-400';
                            } else if (isChosen && !isAnswerKey) {
                              rowStyle =
                                'bg-rose-500/10 border-rose-500/45 text-rose-100 opacity-100';
                              badgeStyle =
                                'bg-rose-500/85 text-white font-semibold border border-rose-400';
                            }

                            return (
                              <div
                                key={key}
                                className={`w-full rounded-lg border px-3.5 py-2.5 flex items-center justify-between gap-3 ${rowStyle}`}
                              >
                                <div className="flex items-center gap-3 min-w-0">
                                  <span
                                    className={`w-6 h-6 rounded-md font-mono text-[12px] flex items-center justify-center shrink-0 ${badgeStyle}`}
                                  >
                                    {key}
                                  </span>
                                  <span className="text-[14.5px] leading-snug select-text">
                                    {q.options[optIdx]}
                                  </span>
                                </div>
                                {isAnswerKey && (
                                  <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                                )}
                                {isChosen && !isAnswerKey && (
                                  <X className="w-4 h-4 text-rose-400 shrink-0" />
                                )}
                              </div>
                            );
                          })}
                        </div>

                        <div
                          className={`mt-3 border-l-2 pl-3.5 py-0.5 space-y-1 text-[13px] leading-relaxed select-text ${
                            isCorrect ? 'border-emerald-500/50' : 'border-rose-500/50'
                          }`}
                        >
                          <div className="text-[12px]">
                            {isCorrect ? (
                              <span className="text-emerald-400 font-medium">回答正确</span>
                            ) : (
                              <span className="text-rose-400 font-medium">
                                {selected ? `你的选择：${selected}` : '未作答'} · 正确答案：
                                {q.answer}
                              </span>
                            )}
                          </div>
                          <p className="text-zinc-300">{q.explanation}</p>
                          {q.evidence && (
                            <p className="text-[12px] text-zinc-500 font-mono">
                              定位句：“{q.evidence}”
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Review Transcript with Evidence Highlight & Click-to-Replay */}
                <div className="rounded-xl bg-[#14161B] border border-white/[0.07] p-4 select-text">
                  <div className="flex items-center justify-between mb-2.5">
                    <span className="text-[11px] font-mono text-zinc-500">
                      TEXT {sIdx + 1} 听力原稿
                    </span>
                    <span className="text-[11px] text-zinc-600">点击任意一句单独重播</span>
                  </div>
                  <div className="space-y-1.5">
                    {sec.lines.map((ln) => {
                      const isPreviewing = previewLineId === ln.id;
                      return (
                        <button
                          key={ln.id}
                          type="button"
                          onClick={() => onPlaySingleLine(ln)}
                          className={`w-full text-left px-2.5 py-1.5 -mx-2.5 rounded-md flex items-start gap-2 transition-colors cursor-pointer group ${
                            isPreviewing
                              ? 'bg-emerald-500/[0.09] text-emerald-200'
                              : 'hover:bg-white/[0.04] text-zinc-300'
                          }`}
                        >
                          <Volume2
                            className={`w-3.5 h-3.5 mt-1 shrink-0 transition-opacity ${
                              isPreviewing
                                ? 'text-emerald-400 opacity-100'
                                : 'text-zinc-600 opacity-0 group-hover:opacity-100'
                            }`}
                          />
                          <span className="text-[13.5px] leading-relaxed">
                            {ln.speaker !== 'default' && (
                              <span
                                className={`inline-block mr-2 px-1.5 py-0.5 rounded text-[10px] font-mono ${
                                  ln.speaker === 'W'
                                    ? 'bg-emerald-500/12 text-emerald-300'
                                    : 'bg-sky-500/12 text-sky-300'
                                }`}
                              >
                                {ln.speaker}:
                              </span>
                            )}
                            {renderHighlightedLine(ln.spokenText, secEvidences)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </section>
            );
          })}
        </div>
      </div>
    );
  }

  // =========================================================================
  // IMMERSIVE ACTIVE ANSWERING STAGE (Visual Focus 100% on Questions + Rhythm Orb)
  // =========================================================================
  const displayedSectionIndices =
    viewMode === 'focus' ? [viewedSectionIdx] : sections.map((s) => s.index);

  const renderQuestionBlock = (q: ExamQuestion, siblingCount: number) => {
    const selected = answers[q.id];
    const isFocused = focusedQuestionId === q.id;
    const dimSibling = siblingCount > 1 && !isFocused;

    return (
      <div
        key={q.id}
        onClick={() => setFocusedQuestionId(q.id)}
        className={`transition-opacity duration-200 ${
          dimSibling ? 'opacity-70 hover:opacity-100' : 'opacity-100'
        } ${
          siblingCount > 1 && isFocused
            ? 'border-l-2 border-emerald-500/65 pl-5 -ml-5'
            : ''
        }`}
      >
        {/* Crisp, large question stem */}
        <div className="flex items-baseline gap-3 text-[20px] sm:text-[21px] leading-[1.5] text-zinc-100 font-medium tracking-[-0.01em] select-text">
          <span className="font-mono text-[15px] text-zinc-500 tabular-nums shrink-0">
            {q.number}.
          </span>
          <span>{q.question}</span>
        </div>

        {/* Clean, airy options */}
        <div className="mt-5 space-y-2.5">
          {EXAM_OPTION_KEYS.map((key, optIdx) => {
            const optText = q.options[optIdx];
            const isChosen = selected === key;
            const isCrossedOut = Boolean(eliminated[`${q.id}:${key}`]) && !isChosen;

            return (
              <button
                key={key}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleSelectOption(q, key);
                }}
                onContextMenu={(e) => handleToggleEliminate(e, q, key)}
                className={`w-full rounded-xl border px-4 py-3.5 text-left flex items-center justify-between gap-3.5 transition-all cursor-pointer ${
                  isChosen
                    ? 'bg-emerald-500/[0.11] border-emerald-500/50 text-emerald-50'
                    : isCrossedOut
                    ? 'bg-[#101216] border-white/[0.04] text-zinc-600'
                    : 'bg-[#13151A] border-white/[0.06] text-zinc-200 hover:border-white/[0.15] hover:bg-[#171A21]'
                }`}
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <span
                    className={`w-7 h-7 rounded-lg font-mono text-[12.5px] flex items-center justify-center shrink-0 transition-colors ${
                      isChosen
                        ? 'bg-emerald-500 text-[#07130E] font-semibold'
                        : isCrossedOut
                        ? 'bg-white/[0.03] text-zinc-600 border border-white/[0.05]'
                        : 'bg-white/[0.05] text-zinc-400 border border-white/[0.07]'
                    }`}
                  >
                    {key}
                  </span>
                  <span
                    className={`text-[15.5px] sm:text-[16px] leading-snug select-text ${
                      isCrossedOut ? 'line-through decoration-zinc-600/80' : ''
                    }`}
                  >
                    {optText}
                  </span>
                </div>

                {isChosen && <Check className="w-4 h-4 text-emerald-400 shrink-0" />}
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  const handlePrevSection = () => {
    const activeIdx = viewMode === 'focus' ? viewedSectionIdx : sectionIdx;
    if (activeIdx <= 0) return;
    const prevIdx = activeIdx - 1;
    if (isAudioActive && !isPaused) {
      setFollowAudio(true);
      setViewedSectionIdx(prevIdx);
      onPlaySection(prevIdx);
    } else {
      handleJumpToSection(prevIdx);
    }
  };

  const handleNextSection = () => {
    const activeIdx = viewMode === 'focus' ? viewedSectionIdx : sectionIdx;
    if (activeIdx >= sections.length - 1) return;
    const nextIdx = activeIdx + 1;
    if (isAudioActive && !isPaused) {
      setFollowAudio(true);
      setViewedSectionIdx(nextIdx);
      onPlaySection(nextIdx);
    } else {
      handleJumpToSection(nextIdx);
    }
  };

  const handleReplayCurrentSection = () => {
    const targetIdx = viewMode === 'focus' ? viewedSectionIdx : sectionIdx;
    setFollowAudio(true);
    setViewedSectionIdx(targetIdx);
    onPlaySection(targetIdx);
  };

  const activeNavIdx = viewMode === 'focus' ? viewedSectionIdx : sectionIdx;

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      {/* Whisper-thin top progress line — zero stacked toolbars */}
      <div className="w-full h-[2px] bg-white/[0.04] shrink-0">
        <div
          className="h-full bg-emerald-500/80 transition-all duration-300"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      {/* Main Centered Question Stage */}
      <div className="relative flex-1 flex flex-col overflow-hidden">
        <div
          ref={scrollAreaRef}
          className="flex-1 overflow-y-auto px-8 flex flex-col items-center"
        >
          <div
            className={`w-full max-w-2xl flex flex-col ${
              viewMode === 'focus' ? 'my-auto py-8 pb-16' : 'py-8 pb-20'
            }`}
          >
          {/* Liquid Glass Orb flanked cleanly by Prev / Next section buttons */}
          <div className="flex flex-col items-center mb-8">
            <div className="w-full grid grid-cols-[1fr_auto_1fr] items-center gap-5">
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={activeNavIdx <= 0}
                  onClick={handlePrevSection}
                  title="切换到上一段"
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.04] hover:bg-white/[0.08] disabled:opacity-30 border border-white/[0.08] text-[12.5px] text-zinc-300 transition-colors cursor-pointer disabled:cursor-not-allowed"
                >
                  <ChevronLeft className="w-3.5 h-3.5 text-zinc-400" />
                  <span>上一段</span>
                </button>
              </div>

              <AudioRhythmOrb
                analyserRef={analyserRef}
                isSpeaking={isSpeakingAnything}
                isPaused={isPaused}
                phase={phase}
                speaker={activeSpeaker}
                countdownProgress={countdownProgress}
                playbackShortcut={playbackShortcut}
                onClick={onTogglePlayPause}
              />

              <div className="flex items-center justify-start gap-2">
                <button
                  type="button"
                  disabled={activeNavIdx >= sections.length - 1}
                  onClick={handleNextSection}
                  title="切换到下一段 (K)"
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.04] hover:bg-white/[0.08] disabled:opacity-30 border border-white/[0.08] text-[12.5px] text-zinc-300 transition-colors cursor-pointer disabled:cursor-not-allowed"
                >
                  <span>下一段</span>
                  <ChevronRight className="w-3.5 h-3.5 text-zinc-400" />
                </button>
              </div>
            </div>

            {/* Quiet status caption + replay current section */}
            <div className="mt-2.5 flex items-center justify-center gap-2 text-[12px] text-zinc-500 tabular-nums flex-wrap">
              <span className="font-mono text-zinc-300">
                TEXT {Math.min(activeNavIdx + 1, sections.length)} / {sections.length}
              </span>
              {sections[activeNavIdx] && (
                <>
                  <span className="text-zinc-700">·</span>
                  <span>{inferSectionLabel(sections[activeNavIdx])}</span>
                </>
              )}
              <span className="text-zinc-700">·</span>
              <span
                className={
                  countdownLabel && !isPaused
                    ? 'text-amber-300/90'
                    : isSpeakingAudio && !isPaused
                    ? activeSpeaker === 'M'
                      ? 'text-sky-300/90'
                      : 'text-emerald-300/90'
                    : 'text-zinc-500'
                }
              >
                {orbStatusLine}
              </span>
              <span className="text-zinc-700">·</span>
              <button
                type="button"
                onClick={handleReplayCurrentSection}
                title="从本段开头重播"
                className="inline-flex items-center gap-1 text-zinc-400 hover:text-emerald-300 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>重播本段</span>
              </button>
            </div>

            {/* Subtle return-to-live-audio hint only when user manually browsed ahead */}
            {viewMode === 'focus' && isAudioActive && viewedSectionIdx !== sectionIdx && (
              <button
                type="button"
                onClick={() => handleJumpToSection(sectionIdx)}
                className="mt-2 text-[11.5px] text-emerald-400/90 hover:text-emerald-300 transition-colors cursor-pointer"
              >
                音频正播至 Text {sectionIdx + 1} · 回到当前段
              </button>
            )}
          </div>

          {/* Questions Canvas */}
          <div className={viewMode === 'focus' ? 'space-y-8' : 'space-y-12'}>
            {displayedSectionIndices.map((sIdx) => {
              const sec = sections[sIdx];
              if (!sec) return null;
              const secQs = questionsBySection.get(sIdx) || [];

              return (
                <section
                  key={sIdx}
                  ref={(el) => {
                    sectionNodeRefs.current[sIdx] = el as HTMLDivElement | null;
                  }}
                  className="space-y-7"
                >
                  {/* Section divider only needed in Full-Paper mode */}
                  {viewMode === 'all' && (
                    <div className="flex items-center justify-between pb-2 border-b border-white/[0.06]">
                      <div className="flex items-center gap-2 text-[11.5px] text-zinc-500">
                        <span className="font-mono text-zinc-300">TEXT {sIdx + 1}</span>
                        <span>{inferSectionLabel(sec)}</span>
                        {isAudioActive && sIdx === sectionIdx && (
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => onPlaySection(sIdx)}
                        className="text-[11px] text-zinc-500 hover:text-zinc-300 transition-colors cursor-pointer"
                      >
                        从本段播放
                      </button>
                    </div>
                  )}

                  {secQs.length === 0 ? (
                    <p className="text-center text-[13px] text-zinc-600 py-4">
                      本段暂无对应题目
                    </p>
                  ) : (
                    <div className="space-y-8">
                      {secQs.map((q) => renderQuestionBlock(q, secQs.length))}
                    </div>
                  )}

                  {/* Optional peek transcript when toggled ON */}
                  {showTranscript && (
                    <div className="mt-6 rounded-xl bg-[#13151A] border border-white/[0.06] p-4 select-text">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-[11px] font-mono text-zinc-500">
                          TEXT {sIdx + 1} 原稿
                        </span>
                        <span className="text-[11px] text-zinc-600">点击单句重播</span>
                      </div>
                      <div className="space-y-1.5">
                        {sec.lines.map((ln, idx) => {
                          const isLive =
                            sIdx === sectionIdx && idx === lineIdx && phase === 'playing';
                          const isPrev = previewLineId === ln.id;
                          return (
                            <button
                              key={ln.id}
                              type="button"
                              onClick={() => onPlaySingleLine(ln)}
                              className={`w-full text-left px-2 py-1 -mx-2 rounded-md text-[13.5px] leading-relaxed transition-colors cursor-pointer ${
                                isLive || isPrev
                                  ? 'bg-emerald-500/[0.08] text-emerald-200'
                                  : 'hover:bg-white/[0.04] text-zinc-400'
                              }`}
                            >
                              {ln.speaker !== 'default' && (
                                <span
                                  className={`inline-block mr-2 font-mono text-[11px] ${
                                    ln.speaker === 'W' ? 'text-emerald-400/90' : 'text-sky-400/90'
                                  }`}
                                >
                                  {ln.speaker}:
                                </span>
                              )}
                              {ln.spokenText}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        </div>
        </div>

        {/* Cinema-style floating live subtitle anchored at bottom of stage */}
        <LiveSubtitle
          visible={showSubtitle}
          phase={phase}
          isPaused={isPaused}
          currentLine={currentLine}
          audioRef={audioRef}
          onDictionaryLookup={onDictionaryLookup}
        />
      </div>

      {/* Minimal Bottom Dock: Readable Section Pills + Quiet Shortcuts + Subtle Actions */}
      <footer className="w-full px-6 py-3 border-t border-white/[0.05] flex items-center justify-between gap-4 shrink-0">
        {/* Left: Clean Section Pills */}
        <div className="flex items-center gap-1.5 min-w-0 overflow-x-auto">
          {sections.map((sec) => {
            const secQs = questionsBySection.get(sec.index) || [];
            const secAnswered = secQs.filter((q) => Boolean(answers[q.id])).length;
            const allDone = secQs.length > 0 && secAnswered === secQs.length;
            const isViewing = viewMode === 'focus' && sec.index === viewedSectionIdx;
            const isPlaying = isAudioActive && sec.index === sectionIdx;

            return (
              <button
                key={sec.index}
                type="button"
                onClick={() => handleJumpToSection(sec.index)}
                title={`Text ${sec.index + 1} · 已答 ${secAnswered}/${secQs.length}`}
                className={`flex items-center gap-1.5 px-2 py-1 rounded-md text-[11.5px] font-mono tabular-nums border transition-colors cursor-pointer shrink-0 ${
                  isViewing
                    ? 'bg-white/[0.08] border-white/[0.16] text-zinc-100'
                    : allDone
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                    : 'bg-white/[0.02] border-white/[0.06] text-zinc-500 hover:text-zinc-300'
                }`}
              >
                {isPlaying && (
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                )}
                <span>T{sec.index + 1}</span>
              </button>
            );
          })}

          <span className="text-[11.5px] font-mono text-zinc-500 tabular-nums ml-1.5 shrink-0">
            {answeredCount}/{questions.length}
          </span>
        </div>

        {/* Center: Whisper-quiet keyboard hints */}
        <div className="hidden lg:flex items-center gap-3 text-[11px] text-zinc-600 shrink-0">
          <span>
            <kbd className="font-mono text-zinc-500">{playbackShortcut}</kbd> 播放/暂停
          </span>
          <span>·</span>
          <span>
            <kbd className="font-mono text-zinc-500">A/B/C</kbd> 作答
          </span>
          <span>·</span>
          <span>右键 排除</span>
          <span>·</span>
          <span>
            <kbd className="font-mono text-zinc-500">{rewindShortcut}</kbd> 回退
          </span>
          <span>·</span>
          <span>
            <kbd className="font-mono text-zinc-500">K</kbd> 下段
          </span>
        </div>

        {/* Right: Quiet Utility Controls + Submit */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setViewMode((v) => (v === 'focus' ? 'all' : 'focus'))}
            title={viewMode === 'focus' ? '切换全卷浏览 (V)' : '切换单段专注 (V)'}
            className="flex items-center gap-1 px-2 py-1 rounded-md text-[11.5px] text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.05] transition-colors cursor-pointer"
          >
            {viewMode === 'focus' ? (
              <>
                <LayoutList className="w-3.5 h-3.5" />
                <span>全卷</span>
              </>
            ) : (
              <>
                <Maximize2 className="w-3.5 h-3.5" />
                <span>专注</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => setShowSubtitle((v) => !v)}
            title="开启/关闭实时同步字幕 (T)"
            className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11.5px] transition-colors cursor-pointer ${
              showSubtitle
                ? 'text-emerald-300 bg-emerald-500/10'
                : 'text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.05]'
            }`}
          >
            <Subtitles className="w-3.5 h-3.5" />
            <span>字幕</span>
          </button>

          <button
            type="button"
            onClick={onToggleTranscript}
            className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11.5px] transition-colors cursor-pointer ${
              showTranscript
                ? 'text-emerald-300 bg-emerald-500/10'
                : 'text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.05]'
            }`}
          >
            {showTranscript ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            <span>原稿</span>
          </button>

          <button
            type="button"
            onClick={onAbandon}
            className="flex items-center gap-1 px-2 py-1 rounded-md text-[11.5px] text-zinc-500 hover:text-rose-300 hover:bg-rose-500/10 transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
            <span>放弃试题</span>
          </button>

          <button
            type="button"
            onClick={handleSubmitExam}
            className={`ml-1 flex items-center gap-1.5 px-3 py-1 rounded-lg text-[12px] font-medium transition-colors cursor-pointer ${
              answeredCount === questions.length || phase === 'finished'
                ? 'bg-emerald-500 hover:bg-emerald-400 text-[#07130E]'
                : 'bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-zinc-300'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{answeredCount === questions.length ? '交卷评分' : '交卷'}</span>
          </button>
        </div>
      </footer>
    </div>
  );
};
