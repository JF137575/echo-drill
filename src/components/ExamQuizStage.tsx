import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  Eye,
  EyeOff,
  SkipBack,
  SkipForward,
  Check,
  X,
  ChevronLeft,
  ChevronRight,
  Volume2,
  FilePlus2,
  CheckCircle2,
  PencilLine,
} from 'lucide-react';
import { ExamOptionKey, ExamQuestion } from '../types';
import { soundEngine } from '../utils/sound';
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
  showTranscript: boolean;
  isInputBlocked: boolean;
  previewLineId: string | null;
  onToggleTranscript: () => void;
  onTogglePlayPause: () => void;
  onRewindR: () => void;
  onSkipSectionK: () => void;
  onPlaySection: (secIdx: number) => void;
  onPlaySingleLine: (line: ExamLine) => void;
  onPauseAudio: () => void;
  onResetPlayback: () => void;
  onBackToEdit: () => void;
  onOpenGenerator: () => void;
}

const OPTION_KEYS: ExamOptionKey[] = ['A', 'B', 'C'];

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
  showTranscript,
  isInputBlocked,
  previewLineId,
  onToggleTranscript,
  onTogglePlayPause,
  onRewindR,
  onSkipSectionK,
  onPlaySection,
  onPlaySingleLine,
  onPauseAudio,
  onResetPlayback,
  onBackToEdit,
  onOpenGenerator,
}) => {
  const [answers, setAnswers] = useState<Record<string, ExamOptionKey>>({});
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

  // Reset local quiz state when a brand-new question set is loaded
  const questionSignature = useMemo(
    () => questions.map((q) => q.id).join('|'),
    [questions]
  );

  useEffect(() => {
    setAnswers({});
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

  // Auto-follow audio when sectionIdx changes during playback
  useEffect(() => {
    if (!followAudio || submitted) return;
    if (phase === 'ready') return;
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
  }, [sectionIdx, followAudio, submitted, phase, viewMode, questionsBySection]);

  const currentSection = sections[sectionIdx] || sections[0];
  const currentLine = currentSection?.lines[lineIdx];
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
    if (viewMode === 'focus') {
      const list = questionsBySection.get(viewedSectionIdx) || [];
      return submitted && wrongOnly ? list.filter((q) => answers[q.id] !== q.answer) : list;
    }
    return submitted && wrongOnly ? questions.filter((q) => answers[q.id] !== q.answer) : questions;
  }, [viewMode, viewedSectionIdx, questionsBySection, questions, submitted, wrongOnly, answers]);

  const handleSelectOption = (q: ExamQuestion, key: ExamOptionKey) => {
    if (submitted) return;
    setAnswers((prev) => ({ ...prev, [q.id]: key }));
    setFocusedQuestionId(q.id);
    soundEngine.playSelect();

    // Auto-advance keyboard focus to the next question inside the same section for fluid multi-question answering
    const secQs = questionsBySection.get(q.sectionIndex) || [];
    const idxInSec = secQs.findIndex((item) => item.id === q.id);
    if (idxInSec !== -1 && idxInSec + 1 < secQs.length) {
      setFocusedQuestionId(secQs[idxInSec + 1].id);
    }
  };

  const handleJumpToSection = (targetIdx: number, questionId?: string) => {
    const clamped = Math.max(0, Math.min(sections.length - 1, targetIdx));
    setViewedSectionIdx(clamped);
    // Re-enable auto-follow if user returns to currently playing section
    if (phase !== 'ready' && phase !== 'finished') {
      setFollowAudio(clamped === sectionIdx);
    }
    if (questionId) {
      setFocusedQuestionId(questionId);
    } else {
      const firstQ = (questionsBySection.get(clamped) || [])[0];
      if (firstQ) setFocusedQuestionId(firstQ.id);
    }
    if (viewMode === 'all') {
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
    setSubmitted(false);
    setWrongOnly(false);
    setViewedSectionIdx(0);
    setFollowAudio(true);
    setFocusedQuestionId(questions[0]?.id ?? null);
    if (scrollAreaRef.current) {
      scrollAreaRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  // Keyboard shortcuts for immersive answering: A/B/C or 1/2/3 to select, ArrowUp/ArrowDown to switch question
  useEffect(() => {
    if (isInputBlocked || submitted) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.repeat) return;

      const list = visibleQuestions;
      if (list.length === 0) return;

      const currentFocusIdx = Math.max(
        0,
        list.findIndex((q) => q.id === focusedQuestionId)
      );
      const activeQ = list[currentFocusIdx] || list[0];

      const keyLower = e.key.toLowerCase();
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

  const statusText = (() => {
    if (phase === 'ready') return '就绪 · 先浏览题干，按 Space 开始播放';
    if (phase === 'finished') return '全部音频播放完成';
    if (isPaused) return countdownLabel || '已暂停';
    if (countdownLabel) return countdownLabel;
    if (phase === 'playing') {
      if (currentLine?.speaker === 'W') return 'W · 女声朗读中';
      if (currentLine?.speaker === 'M') return 'M · 男声朗读中';
      return '朗读中';
    }
    return '播放中';
  })();

  const displayedSectionIndices = useMemo(() => {
    if (viewMode === 'focus') return [viewedSectionIdx];
    const indices = sections.map((s) => s.index);
    if (submitted && wrongOnly) {
      return indices.filter((idx) =>
        (questionsBySection.get(idx) || []).some((q) => answers[q.id] !== q.answer)
      );
    }
    return indices;
  }, [viewMode, viewedSectionIdx, sections, submitted, wrongOnly, questionsBySection, answers]);

  const isAudioActive = phase !== 'ready' && phase !== 'finished';

  return (
    <div className="flex-1 flex flex-col items-center px-6 pb-3.5 pt-3 overflow-hidden">
      {/* 1. Compact Sticky Audio Transport Header */}
      <div className="w-full max-w-4xl flex flex-col gap-2 shrink-0">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          {/* Left: Play/Pause + subtle waveform + status */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onTogglePlayPause}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#07130E] font-medium text-[12.5px] transition-colors cursor-pointer shrink-0"
            >
              {phase === 'ready' ? (
                <>
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>开始播放</span>
                </>
              ) : phase === 'finished' ? (
                <>
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>重新播放</span>
                </>
              ) : isPaused ? (
                <>
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>继续</span>
                </>
              ) : (
                <>
                  <Pause className="w-3.5 h-3.5 fill-current" />
                  <span>暂停</span>
                </>
              )}
            </button>

            {/* Compact 6-bar understated waveform */}
            <div className="flex items-center gap-[3px] h-5 shrink-0">
              {[
                { h: 0.45, d: 0.94 },
                { h: 0.9, d: 1.08 },
                { h: 0.65, d: 0.88 },
                { h: 1.0, d: 1.02 },
                { h: 0.55, d: 1.14 },
                { h: 0.78, d: 0.92 },
              ].map((bar, i) => (
                <span
                  key={i}
                  style={
                    {
                      height: `${Math.round(bar.h * 16)}px`,
                      animationDelay: `${i * 75}ms`,
                      '--wave-dur': `${bar.d}s`,
                    } as React.CSSProperties
                  }
                  className={`w-[2px] rounded-full transition-colors duration-200 ${
                    isSpeakingAudio && !isPaused
                      ? 'bg-emerald-400/90 wave-bar'
                      : phase === 'think_pause' ||
                        phase === 'section_chime_wait' ||
                        phase === 'intro_wait'
                      ? 'bg-amber-400/70'
                      : 'bg-zinc-700'
                  }`}
                />
              ))}
            </div>

            <div className="flex items-center gap-2 min-w-0">
              <span className="font-mono text-[11.5px] text-zinc-400 tabular-nums shrink-0">
                Text {Math.min(sectionIdx + 1, sections.length)}/{sections.length}
              </span>
              <span className="text-zinc-700">·</span>
              <span className="text-[12px] text-zinc-400 truncate tabular-nums">
                {statusText}
              </span>
            </div>
          </div>

          {/* Right: Transport & View Controls */}
          <div className="flex items-center gap-1.5 shrink-0">
            {phase !== 'ready' && (
              <>
                <button
                  type="button"
                  onClick={onRewindR}
                  title="回退本段开头 (R)"
                  className="flex items-center gap-1 px-2 py-1 rounded-md bg-[#14161B] hover:bg-[#1B1E25] border border-white/[0.08] text-[11.5px] text-zinc-300 transition-colors cursor-pointer"
                >
                  <SkipBack className="w-3 h-3 text-zinc-400" />
                  <span className="font-mono">R</span>
                </button>
                {phase !== 'finished' && (
                  <button
                    type="button"
                    onClick={onSkipSectionK}
                    title="跳过本段 (K)"
                    className="flex items-center gap-1 px-2 py-1 rounded-md bg-[#14161B] hover:bg-[#1B1E25] border border-white/[0.08] text-[11.5px] text-zinc-300 transition-colors cursor-pointer"
                  >
                    <span className="font-mono">K</span>
                    <SkipForward className="w-3 h-3 text-zinc-400" />
                  </button>
                )}
              </>
            )}

            {/* Focus vs All-paper view toggle */}
            <div className="inline-flex items-center rounded-md bg-[#14161B] border border-white/[0.08] p-0.5 text-[11.5px]">
              <button
                type="button"
                onClick={() => setViewMode('focus')}
                className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
                  viewMode === 'focus'
                    ? 'bg-white/[0.09] text-zinc-100'
                    : 'text-zinc-500 hover:text-zinc-300'
                }`}
              >
                单段
              </button>
              <button
                type="button"
                onClick={() => setViewMode('all')}
                className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
                  viewMode === 'all'
                    ? 'bg-white/[0.09] text-zinc-100'
                    : 'text-zinc-500 hover:text-zinc-300'
                }`}
              >
                全卷
              </button>
            </div>

            <button
              type="button"
              onClick={onToggleTranscript}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11.5px] transition-colors cursor-pointer ${
                showTranscript || submitted
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-[#14161B] hover:bg-[#1B1E25] border-white/[0.08] text-zinc-300'
              }`}
            >
              {showTranscript || submitted ? (
                <EyeOff className="w-3.5 h-3.5" />
              ) : (
                <Eye className="w-3.5 h-3.5" />
              )}
              <span>{showTranscript || submitted ? '原稿已显' : '原稿'}</span>
            </button>

            <button
              type="button"
              onClick={onBackToEdit}
              title="返回导入与编辑原稿"
              className="flex items-center gap-1 px-2 py-1 rounded-md text-[11.5px] text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.05] transition-colors cursor-pointer"
            >
              <PencilLine className="w-3 h-3" />
              <span>编辑</span>
            </button>
          </div>
        </div>

        {/* Slim Progress Bar */}
        <div className="h-[2px] rounded-full bg-white/[0.06] overflow-hidden">
          <div
            className="h-full rounded-full bg-emerald-500/85 transition-all duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        {/* 2. Compact Section & Question Navigator Strip */}
        <div className="flex items-center gap-2 overflow-x-auto py-0.5">
          {sections.map((sec) => {
            const secQs = questionsBySection.get(sec.index) || [];
            const isPlayingThis = isAudioActive && sec.index === sectionIdx;
            const isViewingThis = viewMode === 'focus' && sec.index === viewedSectionIdx;

            return (
              <div
                key={sec.index}
                className={`flex items-center gap-1 px-2 py-1 rounded-lg border shrink-0 transition-colors ${
                  isViewingThis
                    ? 'bg-[#171A21] border-white/[0.15]'
                    : 'bg-[#121419] border-white/[0.06]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleJumpToSection(sec.index)}
                  className={`flex items-center gap-1.5 text-[11px] font-mono pr-1 transition-colors cursor-pointer ${
                    isViewingThis ? 'text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'
                  }`}
                >
                  {isPlayingThis && (
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  )}
                  <span>T{sec.index + 1}</span>
                </button>

                {secQs.map((q) => {
                  const chosen = answers[q.id];
                  const isCorrect = submitted && chosen === q.answer;
                  const isWrong = submitted && chosen !== q.answer;
                  const isFocused = !submitted && focusedQuestionId === q.id;

                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => handleJumpToSection(sec.index, q.id)}
                      className={`min-w-[22px] h-[22px] px-1 rounded text-[11px] font-mono tabular-nums border transition-colors cursor-pointer ${
                        submitted
                          ? isCorrect
                            ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                            : isWrong
                            ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                            : 'bg-white/[0.03] border-white/[0.08] text-zinc-500'
                          : chosen
                          ? 'bg-emerald-500/14 border-emerald-500/40 text-emerald-300'
                          : 'bg-white/[0.03] border-white/[0.08] text-zinc-500 hover:text-zinc-200'
                      } ${isFocused ? 'ring-1 ring-emerald-400/60' : ''}`}
                    >
                      {q.number}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>

        {/* 3. Post-Submit Score Summary Strip */}
        {submitted && (
          <div className="rounded-lg bg-[#14161B] border border-white/[0.08] px-4 py-2.5 flex items-center justify-between gap-4 flex-wrap">
            <div className="flex items-center gap-3.5">
              <div className="flex items-baseline gap-1.5 font-mono tabular-nums">
                <span className="text-[20px] font-semibold text-emerald-400">{stats.correct}</span>
                <span className="text-[13px] text-zinc-500">/ {stats.total}</span>
              </div>
              <div className="h-4 w-px bg-white/[0.08]" />
              <div className="text-[12.5px] text-zinc-300 tabular-nums">
                正确率 <span className="font-mono text-zinc-100">{stats.accuracy}%</span>
                {stats.wrong > 0 ? (
                  <span className="text-zinc-500 ml-2">错题 / 未答 {stats.wrong} 道</span>
                ) : (
                  <span className="text-emerald-400 ml-2">全对</span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2">
              {stats.wrong > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setWrongOnly((v) => !v);
                    if (!wrongOnly) setViewMode('all');
                  }}
                  className={`px-2.5 py-1.5 rounded-md border text-[12px] transition-colors cursor-pointer ${
                    wrongOnly
                      ? 'bg-rose-500/12 border-rose-500/35 text-rose-300'
                      : 'bg-white/[0.04] hover:bg-white/[0.08] border-white/[0.08] text-zinc-300'
                  }`}
                >
                  {wrongOnly ? '查看全部题目' : `只看错题 (${stats.wrong})`}
                </button>
              )}
              <button
                type="button"
                onClick={handleRedoExam}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[12px] text-zinc-300 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5 text-zinc-400" />
                <span>重做本卷</span>
              </button>
              <button
                type="button"
                onClick={onOpenGenerator}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-500 hover:bg-emerald-400 text-[#07130E] font-medium text-[12px] transition-colors cursor-pointer"
              >
                <FilePlus2 className="w-3.5 h-3.5" />
                <span>再生成一套</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 4. Scrollable Immersive Question Canvas */}
      <div
        ref={scrollAreaRef}
        className="flex-1 w-full max-w-4xl overflow-y-auto py-5 pr-1 space-y-10"
      >
        {displayedSectionIndices.length === 0 ? (
          <div className="py-16 text-center text-[13.5px] text-zinc-500">
            没有符合筛选条件的题目
          </div>
        ) : (
          displayedSectionIndices.map((sIdx) => {
            const sec = sections[sIdx];
            if (!sec) return null;
            const secQuestions = questionsBySection.get(sIdx) || [];
            const filteredQuestions =
              submitted && wrongOnly
                ? secQuestions.filter((q) => answers[q.id] !== q.answer)
                : secQuestions;
            const isPlayingThis = isAudioActive && sIdx === sectionIdx;
            const secEvidences = submitted
              ? secQuestions.map((q) => q.evidence || '').filter(Boolean)
              : [];

            return (
              <section
                key={sIdx}
                ref={(el) => {
                  sectionNodeRefs.current[sIdx] = el as HTMLDivElement | null;
                }}
                className="space-y-6"
              >
                {/* Section Header */}
                <div className="flex items-center justify-between gap-3 pb-2.5 border-b border-white/[0.07]">
                  <div className="flex items-center gap-2.5">
                    <span className="font-mono text-[12px] font-semibold tracking-wider text-zinc-200">
                      TEXT {sIdx + 1}
                    </span>
                    <span className="text-[11.5px] text-zinc-500">
                      {inferSectionLabel(sec)}
                    </span>
                    {secQuestions.length > 0 && (
                      <span className="text-[11.5px] text-zinc-600 font-mono tabular-nums">
                        {secQuestions.length === 1
                          ? `第 ${secQuestions[0].number} 题`
                          : `第 ${secQuestions[0].number}–${
                              secQuestions[secQuestions.length - 1].number
                            } 题`}
                      </span>
                    )}
                    {isPlayingThis && (
                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/25 text-[11px] text-emerald-300">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                        正在播放
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {viewMode === 'focus' && isAudioActive && sIdx !== sectionIdx && (
                      <button
                        type="button"
                        onClick={() => {
                          setFollowAudio(true);
                          setViewedSectionIdx(sectionIdx);
                        }}
                        className="text-[11.5px] text-emerald-400/90 hover:text-emerald-300 transition-colors cursor-pointer"
                      >
                        音频正播至 Text {sectionIdx + 1} · 回到当前段
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => onPlaySection(sIdx)}
                      className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.07] text-[11.5px] text-zinc-300 transition-colors cursor-pointer"
                    >
                      <Play className="w-3 h-3 text-zinc-400" />
                      <span>播放本段</span>
                    </button>
                  </div>
                </div>

                {/* Questions */}
                {filteredQuestions.length === 0 ? (
                  <p className="text-[13px] text-zinc-500 py-2">本段暂无对应题目</p>
                ) : (
                  <div className="space-y-7">
                    {filteredQuestions.map((q) => {
                      const selected = answers[q.id];
                      const isCorrect = submitted && selected === q.answer;
                      const isFocused = !submitted && focusedQuestionId === q.id;

                      return (
                        <div
                          key={q.id}
                          onClick={() => !submitted && setFocusedQuestionId(q.id)}
                          className={`transition-colors ${
                            isFocused
                              ? 'border-l-2 border-emerald-500/70 pl-4 -ml-4'
                              : 'pl-0'
                          }`}
                        >
                          {/* Question Stem */}
                          <div className="flex items-baseline gap-2.5 text-[16px] leading-relaxed text-zinc-100 font-medium select-text">
                            <span className="font-mono text-[14px] text-zinc-500 tabular-nums shrink-0">
                              {q.number}.
                            </span>
                            <span>{q.question}</span>
                          </div>

                          {/* Options A / B / C */}
                          <div className="mt-3.5 space-y-2">
                            {OPTION_KEYS.map((key, optIdx) => {
                              const optText = q.options[optIdx];
                              const isChosen = selected === key;
                              const isAnswerKey = q.answer === key;

                              let rowStyle =
                                'bg-[#14161B] border-white/[0.07] text-zinc-200 hover:border-white/[0.16] hover:bg-[#191C22]';
                              let badgeStyle =
                                'bg-white/[0.05] text-zinc-400 border border-white/[0.08]';

                              if (!submitted && isChosen) {
                                rowStyle =
                                  'bg-emerald-500/10 border-emerald-500/45 text-emerald-50';
                                badgeStyle =
                                  'bg-emerald-500 text-[#07130E] font-semibold border border-emerald-400';
                              } else if (submitted) {
                                if (isAnswerKey) {
                                  rowStyle =
                                    'bg-emerald-500/10 border-emerald-500/45 text-emerald-50';
                                  badgeStyle =
                                    'bg-emerald-500 text-[#07130E] font-semibold border border-emerald-400';
                                } else if (isChosen && !isAnswerKey) {
                                  rowStyle =
                                    'bg-rose-500/10 border-rose-500/45 text-rose-100';
                                  badgeStyle =
                                    'bg-rose-500/85 text-white font-semibold border border-rose-400';
                                } else {
                                  rowStyle =
                                    'bg-[#121419] border-white/[0.05] text-zinc-500 opacity-65';
                                  badgeStyle =
                                    'bg-white/[0.03] text-zinc-600 border border-white/[0.06]';
                                }
                              }

                              return (
                                <button
                                  key={key}
                                  type="button"
                                  disabled={submitted}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleSelectOption(q, key);
                                  }}
                                  className={`w-full rounded-lg border px-3.5 py-2.5 text-left flex items-center justify-between gap-3 transition-colors ${
                                    submitted ? 'cursor-default' : 'cursor-pointer'
                                  } ${rowStyle}`}
                                >
                                  <div className="flex items-center gap-3 min-w-0">
                                    <span
                                      className={`w-6 h-6 rounded-md font-mono text-[12px] flex items-center justify-center shrink-0 transition-colors ${badgeStyle}`}
                                    >
                                      {key}
                                    </span>
                                    <span className="text-[14.5px] leading-snug select-text">
                                      {optText}
                                    </span>
                                  </div>

                                  {!submitted && isChosen && (
                                    <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                                  )}
                                  {submitted && isAnswerKey && (
                                    <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                                  )}
                                  {submitted && isChosen && !isAnswerKey && (
                                    <X className="w-4 h-4 text-rose-400 shrink-0" />
                                  )}
                                </button>
                              );
                            })}
                          </div>

                          {/* Post-submit Explanation & Evidence */}
                          {submitted && (
                            <div
                              className={`mt-3 border-l-2 pl-3.5 py-0.5 space-y-1 text-[12.5px] leading-relaxed select-text ${
                                isCorrect
                                  ? 'border-emerald-500/50 text-zinc-300'
                                  : 'border-rose-500/50 text-zinc-300'
                              }`}
                            >
                              <div className="flex items-center gap-2 text-[12px]">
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
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Inline Section Transcript (when toggled ON or after submission) */}
                {(showTranscript || submitted) && (
                  <div className="rounded-lg bg-[#14161B] border border-white/[0.07] p-4 select-text">
                    <div className="flex items-center justify-between mb-2.5">
                      <span className="text-[11px] font-mono text-zinc-500">
                        TEXT {sIdx + 1} 听力原稿
                      </span>
                      <span className="text-[11px] text-zinc-600">点击任意一句单独重播</span>
                    </div>
                    <div className="space-y-1.5">
                      {sec.lines.map((ln, idx) => {
                        const isLiveLine =
                          sIdx === sectionIdx && idx === lineIdx && phase === 'playing';
                        const isPreviewing = previewLineId === ln.id;

                        return (
                          <button
                            key={ln.id}
                            type="button"
                            onClick={() => onPlaySingleLine(ln)}
                            className={`w-full text-left px-2.5 py-1.5 -mx-2.5 rounded-md flex items-start gap-2 transition-colors cursor-pointer group ${
                              isLiveLine || isPreviewing
                                ? 'bg-emerald-500/[0.08] text-emerald-200'
                                : 'hover:bg-white/[0.04] text-zinc-300'
                            }`}
                          >
                            <Volume2
                              className={`w-3.5 h-3.5 mt-1 shrink-0 transition-opacity ${
                                isLiveLine || isPreviewing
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
                              {submitted
                                ? renderHighlightedLine(ln.spokenText, secEvidences)
                                : ln.spokenText}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </section>
            );
          })
        )}
      </div>

      {/* 5. Bottom Submission & Navigation Strip */}
      {!submitted && (
        <div className="w-full max-w-4xl pt-3 pb-2 border-t border-white/[0.07] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2">
            {viewMode === 'focus' && sections.length > 1 && (
              <>
                <button
                  type="button"
                  disabled={viewedSectionIdx <= 0}
                  onClick={() => handleJumpToSection(viewedSectionIdx - 1)}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white/[0.04] hover:bg-white/[0.08] disabled:opacity-35 border border-white/[0.07] text-[12px] text-zinc-300 transition-colors cursor-pointer disabled:cursor-not-allowed"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>上一段</span>
                </button>
                <button
                  type="button"
                  disabled={viewedSectionIdx >= sections.length - 1}
                  onClick={() => handleJumpToSection(viewedSectionIdx + 1)}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white/[0.04] hover:bg-white/[0.08] disabled:opacity-35 border border-white/[0.07] text-[12px] text-zinc-300 transition-colors cursor-pointer disabled:cursor-not-allowed"
                >
                  <span>下一段</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </>
            )}
            <span className="text-[12px] text-zinc-500 tabular-nums ml-1">
              已作答 <span className="font-mono text-zinc-300">{answeredCount}</span> /{' '}
              <span className="font-mono text-zinc-300">{questions.length}</span> 题
            </span>
          </div>

          <button
            type="button"
            onClick={handleSubmitExam}
            className={`flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-[12.5px] font-medium transition-colors cursor-pointer ${
              answeredCount === questions.length || phase === 'finished'
                ? 'bg-emerald-500 hover:bg-emerald-400 text-[#07130E]'
                : 'bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.1] text-zinc-200'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>
              {answeredCount === questions.length ? '交卷评分' : '提前交卷'}
            </span>
          </button>
        </div>
      )}

      {/* 6. Compact Shortcut Footer */}
      <footer className="w-full max-w-4xl pt-1.5 flex items-center justify-center gap-3.5 text-[11px] text-zinc-500 shrink-0 flex-wrap">
        <span>
          <kbd className="font-mono text-zinc-400">Space</kbd> 播放 / 暂停
        </span>
        <span className="text-zinc-700">·</span>
        <span>
          <kbd className="font-mono text-zinc-400">A/B/C</kbd> 或{' '}
          <kbd className="font-mono text-zinc-400">1/2/3</kbd> 作答
        </span>
        <span className="text-zinc-700">·</span>
        <span>
          <kbd className="font-mono text-zinc-400">↑/↓</kbd> 切题
        </span>
        <span className="text-zinc-700">·</span>
        <span>
          <kbd className="font-mono text-zinc-400">R</kbd> 回退段首
        </span>
        <span className="text-zinc-700">·</span>
        <span>
          <kbd className="font-mono text-zinc-400">K</kbd> 跳过本段
        </span>
      </footer>
    </div>
  );
};
