import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  Eye,
  EyeOff,
  ArrowRight,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  FilePlus2,
  Copy,
  Check,
  X,
  Loader2,
  ListChecks,
  Subtitles,
} from 'lucide-react';
import { ExamQuestion, KeyBindings, TTSSettings } from '../types';
import { formatKeyCode, matchesKeyBinding } from '../utils/keymatch';
import { soundEngine } from '../utils/sound';
import { getVoiceForSpeaker } from '../utils/tts';
import { MaterialGeneratorModal } from './MaterialGeneratorModal';
import { ExamQuizStage } from './ExamQuizStage';
import { AudioRhythmOrb } from './AudioRhythmOrb';
import { LiveSubtitle } from './LiveSubtitle';

export type SpeakerRole = 'W' | 'M' | 'default';

export interface ExamLine {
  id: string;
  speaker: SpeakerRole;
  spokenText: string;
  rawLine: string;
}

export interface ExamSection {
  index: number;
  lines: ExamLine[];
}

export type ExamPhase =
  | 'ready'
  | 'intro_wait'
  | 'section_chime_wait'
  | 'playing'
  | 'line_gap'
  | 'think_pause'
  | 'finished';

interface ExamModeProps {
  ttsSettings: TTSSettings;
  keybindings: KeyBindings;
  isActive: boolean;
  isModalOpen: boolean;
  weaknessCount: number;
  resetSignal?: number;
  onOpenPromptSettings: () => void;
}

const SAMPLE_EXAM_TEXT = [
  'W: Hey Jim, are you still heading upstate to visit your uncle this weekend?',
  'M: Actually, that fell through—he got called away on an urgent business trip. I was supposed to catch up with an old high school friend instead, but she had to push it to next month. So I ended up grabbing a last-minute ticket for the international robotics expo downtown.',
  '$',
  'W: Excuse me, does this train stop at Central Station?',
  "M: No, this is the express line. You'll need to get off at Platform No.4 and transfer to the local train.",
  '$',
  'Attention all passengers. The flight to Seattle has been moved to Gate 18 due to a minor schedule adjustment.',
].join('\n');

const SAMPLE_EXAM_QUESTIONS: ExamQuestion[] = [
  {
    id: 'sample_q1',
    sectionIndex: 0,
    number: 1,
    question: 'What will the man probably do this weekend?',
    options: [
      'Visit his uncle upstate.',
      'Catch up with an old friend.',
      'Go to a robotics expo downtown.',
    ],
    answer: 'C',
    explanation: '男士原本计划看望叔叔或见高中老友，但两者都因故取消，最后买了市中心国际机器人展的门票。',
    evidence:
      'So I ended up grabbing a last-minute ticket for the international robotics expo downtown.',
  },
  {
    id: 'sample_q2',
    sectionIndex: 1,
    number: 2,
    question: 'Where should the woman get off to transfer?',
    options: ['At Central Station.', 'At Platform No.4.', 'At the express terminal.'],
    answer: 'B',
    explanation: '男士表示这是不停中央车站的快车，女士需要在4号站台下车换乘慢车。',
    evidence: "You'll need to get off at Platform No.4 and transfer to the local train.",
  },
  {
    id: 'sample_q3',
    sectionIndex: 2,
    number: 3,
    question: 'What is the announcement mainly about?',
    options: [
      'A boarding gate change.',
      'A flight cancellation.',
      'A luggage claim notice.',
    ],
    answer: 'A',
    explanation: '广播通知飞往西雅图的航班因时刻微调改至18号登机口。',
    evidence: 'The flight to Seattle has been moved to Gate 18 due to a minor schedule adjustment.',
  },
];

const LINE_GAP_MS = 450;

export function parseExamScript(raw: string): ExamSection[] {
  const sections: ExamSection[] = [];
  let currentLines: ExamLine[] = [];
  let seq = 1;

  for (const rawLine of raw.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    if (trimmed === '$') {
      if (currentLines.length > 0) {
        sections.push({ index: sections.length, lines: currentLines });
        currentLines = [];
      }
      continue;
    }

    const speakerMatch = trimmed.match(/^([WwMm])\s*[:：]\s*(.+)$/);
    let speaker: SpeakerRole = 'default';
    let spokenText = trimmed;

    if (speakerMatch) {
      speaker = speakerMatch[1].toUpperCase() === 'W' ? 'W' : 'M';
      spokenText = speakerMatch[2].trim();
    }

    if (!spokenText) continue;
    currentLines.push({
      id: `ex_${seq++}`,
      speaker,
      spokenText,
      rawLine: trimmed,
    });
  }

  if (currentLines.length > 0) {
    sections.push({ index: sections.length, lines: currentLines });
  }

  return sections;
}

export const ExamMode: React.FC<ExamModeProps> = ({
  ttsSettings,
  keybindings,
  isActive,
  isModalOpen,
  weaknessCount,
  resetSignal = 0,
  onOpenPromptSettings,
}) => {
  const [rawText, setRawText] = useState('');
  const [questions, setQuestions] = useState<ExamQuestion[]>([]);
  const [generatingQuestions, setGeneratingQuestions] = useState(false);
  const [questionGenError, setQuestionGenError] = useState<string | null>(null);
  const [previewLineId, setPreviewLineId] = useState<string | null>(null);
  const [generatorOpen, setGeneratorOpen] = useState(false);
  const [sections, setSections] = useState<ExamSection[] | null>(null);
  const [sectionIdx, setSectionIdx] = useState(0);
  const [lineIdx, setLineIdx] = useState(0);
  const [phase, setPhase] = useState<ExamPhase>('ready');
  const [isPaused, setIsPaused] = useState(false);
  const [showSubtitle, setShowSubtitle] = useState(false);
  const [showTranscript, setShowTranscript] = useState(false);
  const [countdownLabel, setCountdownLabel] = useState<string>('');
  const [countdownProgress, setCountdownProgress] = useState<number | null>(null);
  const [isSpeakingAudio, setIsSpeakingAudio] = useState(false);

  // AI Format Converter mini-tool state
  const [formatterOpen, setFormatterOpen] = useState(false);
  const [formatterInput, setFormatterInput] = useState('');
  const [formatterOutput, setFormatterOutput] = useState('');
  const [formatterBusy, setFormatterBusy] = useState(false);
  const [formatterCopied, setFormatterCopied] = useState(false);
  const [formatterHint, setFormatterHint] = useState('');

  // Refs for rock-solid async playback & cancellation
  const runIdRef = useRef(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const activeSourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const previewSourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const audioCacheRef = useRef<Map<string, string>>(new Map());
  const phaseRef = useRef<ExamPhase>('ready');
  const sectionIdxRef = useRef(0);
  const lineIdxRef = useRef(0);
  const isPausedRef = useRef(false);
  const pauseResumeResolverRef = useRef<(() => void) | null>(null);

  phaseRef.current = phase;
  sectionIdxRef.current = sectionIdx;
  lineIdxRef.current = lineIdx;
  isPausedRef.current = isPaused;

  const fetchAudioForLine = useCallback(
    async (line: ExamLine): Promise<string> => {
      const voice = getVoiceForSpeaker(ttsSettings, line.speaker);
      const key = `${ttsSettings.provider}|${voice}|${ttsSettings.rate}|${line.spokenText}`;
      const cached = audioCacheRef.current.get(key);
      if (cached) return cached;
      const base64 = await window.echoAPI.tts.synthesize(line.spokenText, voice);
      audioCacheRef.current.set(key, base64);
      return base64;
    },
    [ttsSettings]
  );

  const attachAnalyser = useCallback(
    (audio: HTMLAudioElement): MediaElementAudioSourceNode | null => {
      try {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (!AudioCtx) return null;
        if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
          audioCtxRef.current = new AudioCtx();
          analyserRef.current = null;
        }
        const ctx = audioCtxRef.current;
        if (ctx.state === 'suspended') {
          void ctx.resume();
        }
        if (!analyserRef.current) {
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 128;
          analyser.smoothingTimeConstant = 0.72;
          analyser.connect(ctx.destination);
          analyserRef.current = analyser;
        }
        const source = ctx.createMediaElementSource(audio);
        source.connect(analyserRef.current);
        return source;
      } catch {
        return null;
      }
    },
    []
  );

  // Stop any ongoing audio/timers cleanly
  const stopPreviewAudio = useCallback(() => {
    if (previewSourceRef.current) {
      try {
        previewSourceRef.current.disconnect();
      } catch {
        // ignore
      }
      previewSourceRef.current = null;
    }
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current.onended = null;
      previewAudioRef.current.onerror = null;
      previewAudioRef.current = null;
    }
    setPreviewLineId(null);
  }, []);

  const abortPlayback = useCallback(() => {
    runIdRef.current++;
    if (activeSourceRef.current) {
      try {
        activeSourceRef.current.disconnect();
      } catch {
        // ignore
      }
      activeSourceRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current = null;
    }
    stopPreviewAudio();
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeakingAudio(false);
    setCountdownLabel('');
    setCountdownProgress(null);
    if (pauseResumeResolverRef.current) {
      const res = pauseResumeResolverRef.current;
      pauseResumeResolverRef.current = null;
      res();
    }
  }, [stopPreviewAudio]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      abortPlayback();
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        void audioCtxRef.current.close().catch(() => {});
      }
      audioCtxRef.current = null;
      analyserRef.current = null;
    };
  }, [abortPlayback]);

  // Background prefetch all lines in upcoming sections
  useEffect(() => {
    if (!sections || sections.length === 0) return;
    let cancelled = false;
    (async () => {
      for (const sec of sections) {
        for (const line of sec.lines) {
          if (cancelled) return;
          try {
            await fetchAudioForLine(line);
          } catch {
            // ignore prefetch error; will retry on playback
          }
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sections, fetchAudioForLine]);

  /** Pausable sleep with smooth countdown label support */
  const pausableWait = useCallback(
    async (totalMs: number, runId: number, labelPrefix?: string): Promise<boolean> => {
      let remaining = Math.max(0, totalMs);
      const step = 50;

      while (remaining > 0) {
        if (runIdRef.current !== runId) return false;

        if (isPausedRef.current) {
          if (labelPrefix) {
            setCountdownLabel(`${labelPrefix}（已暂停 ${(remaining / 1000).toFixed(1)}s）`);
          }
          await new Promise<void>((resolve) => {
            pauseResumeResolverRef.current = resolve;
          });
          if (runIdRef.current !== runId) return false;
          continue;
        }

        if (labelPrefix) {
          setCountdownLabel(`${labelPrefix} ${(remaining / 1000).toFixed(1)}s`);
          setCountdownProgress(totalMs > 0 ? Math.max(0, Math.min(1, remaining / totalMs)) : 0);
        }

        const chunk = Math.min(step, remaining);
        await new Promise((r) => setTimeout(r, chunk));
        if (!isPausedRef.current) {
          remaining -= chunk;
        }
      }
      setCountdownLabel('');
      setCountdownProgress(null);
      return runIdRef.current === runId;
    },
    []
  );

  /** Play one line's TTS audio with pause/resume support */
  const playLineAudio = useCallback(
    async (line: ExamLine, runId: number): Promise<boolean> => {
      try {
        const src = await fetchAudioForLine(line);
        if (runIdRef.current !== runId) return false;

        return await new Promise<boolean>((resolve) => {
          const audio = new Audio(src);
          audioRef.current = audio;
          const source = attachAnalyser(audio);
          activeSourceRef.current = source;

          const finish = (ok: boolean) => {
            if (activeSourceRef.current === source) {
              try {
                source?.disconnect();
              } catch {
                // ignore
              }
              activeSourceRef.current = null;
            }
            if (audioRef.current === audio) audioRef.current = null;
            setIsSpeakingAudio(false);
            resolve(ok && runIdRef.current === runId);
          };

          audio.onended = () => finish(true);
          audio.onerror = () => finish(true);

          // If paused right before starting, wait for resume
          const startPlay = async () => {
            while (isPausedRef.current) {
              if (runIdRef.current !== runId) return finish(false);
              await new Promise<void>((res) => {
                pauseResumeResolverRef.current = res;
              });
            }
            if (runIdRef.current !== runId) return finish(false);
            setIsSpeakingAudio(true);
            try {
              await audio.play();
            } catch {
              finish(true);
            }
          };

          void startPlay();
        });
      } catch {
        // Fallback Web Speech API if network TTS fails
        if (runIdRef.current !== runId) return false;
        return await new Promise<boolean>((resolve) => {
          if (!('speechSynthesis' in window)) return resolve(true);
          window.speechSynthesis.cancel();
          const utter = new SpeechSynthesisUtterance(line.spokenText);
          utter.lang = 'en-US';
          utter.onstart = () => setIsSpeakingAudio(true);
          utter.onend = () => {
            setIsSpeakingAudio(false);
            resolve(runIdRef.current === runId);
          };
          utter.onerror = () => {
            setIsSpeakingAudio(false);
            resolve(runIdRef.current === runId);
          };
          window.speechSynthesis.speak(utter);
        });
      }
    },
    [fetchAudioForLine, attachAnalyser]
  );

  /**
   * Master continuous playback runner starting from `(startSectionIdx, startLineIdx)`.
   * - `entryCue === 'double_intro'`: plays the 2-pulse start cue + 3s prep wait before section 0
   * - `entryCue === 'section_chime'`: plays the single section chime + reaction pause (used on R rewind / K skip)
   * - `entryCue === 'none'`: zero-delay immediate playback of the target single line (used on Ctrl+R)
   */
  const runFromSection = useCallback(
    async (
      targetSections: ExamSection[],
      startSectionIdx: number,
      entryCue: 'double_intro' | 'section_chime' | 'none',
      startLineIdx = 0
    ) => {
      abortPlayback();
      const runId = ++runIdRef.current;
      setIsPaused(false);
      isPausedRef.current = false;

      const thinkMs = Math.round((ttsSettings.examThinkPauseSec ?? 3.5) * 1000);
      const reactMs = Math.round((ttsSettings.examReactPauseSec ?? 1.2) * 1000);

      for (let sIdx = startSectionIdx; sIdx < targetSections.length; sIdx++) {
        if (runIdRef.current !== runId) return;
        const sec = targetSections[sIdx];
        setSectionIdx(sIdx);
        sectionIdxRef.current = sIdx;

        const firstLine = sIdx === startSectionIdx ? Math.min(startLineIdx, sec.lines.length - 1) : 0;
        setLineIdx(firstLine);
        lineIdxRef.current = firstLine;

        // Play entry cue on first section of this run (skipped when entryCue === 'none')
        if (sIdx === startSectionIdx && entryCue !== 'none') {
          if (entryCue === 'double_intro') {
            setPhase('intro_wait');
            soundEngine.playExamStartDoubleTone();
            const ok = await pausableWait(3000, runId, '请准备试卷，即将开始');
            if (!ok) return;
          } else {
            setPhase('section_chime_wait');
            soundEngine.playSectionChime();
            const ok = await pausableWait(reactMs, runId, '准备进入本段');
            if (!ok) return;
          }
        }

        // Play each dialogue line inside the section
        for (let lIdx = firstLine; lIdx < sec.lines.length; lIdx++) {
          if (runIdRef.current !== runId) return;
          setLineIdx(lIdx);
          lineIdxRef.current = lIdx;
          setPhase('playing');
          const ok = await playLineAudio(sec.lines[lIdx], runId);
          if (!ok) return;

          // Natural brief pause between lines in the same section
          if (lIdx < sec.lines.length - 1) {
            setPhase('line_gap');
            const gapOk = await pausableWait(LINE_GAP_MS, runId);
            if (!gapOk) return;
          }
        }

        // End of section: if there is a next section, perform Think Pause -> Chime -> Reaction Pause
        if (sIdx < targetSections.length - 1) {
          setPhase('think_pause');
          const thinkOk = await pausableWait(thinkMs, runId, '思考时间');
          if (!thinkOk) return;

          // Advance section index as the chime rings for the upcoming section
          const nextIdx = sIdx + 1;
          setSectionIdx(nextIdx);
          sectionIdxRef.current = nextIdx;
          setLineIdx(0);
          lineIdxRef.current = 0;
          setPhase('section_chime_wait');
          soundEngine.playSectionChime();

          const reactOk = await pausableWait(reactMs, runId, '下一段即将开始');
          if (!reactOk) return;
        }
      }

      if (runIdRef.current !== runId) return;
      setPhase('finished');
      soundEngine.playComplete();
    },
    [
      abortPlayback,
      pausableWait,
      playLineAudio,
      ttsSettings.examThinkPauseSec,
      ttsSettings.examReactPauseSec,
    ]
  );

  const handleTogglePlayPause = useCallback(() => {
    if (!sections || sections.length === 0) return;

    if (phaseRef.current === 'ready' || phaseRef.current === 'finished') {
      void runFromSection(sections, 0, 'double_intro');
      return;
    }

    if (!isPausedRef.current) {
      // Pause
      isPausedRef.current = true;
      setIsPaused(true);
      if (audioRef.current && !audioRef.current.paused) {
        audioRef.current.pause();
        setIsSpeakingAudio(false);
      }
    } else {
      // Resume
      isPausedRef.current = false;
      setIsPaused(false);
      if (audioRef.current && audioRef.current.paused && !audioRef.current.ended) {
        setIsSpeakingAudio(true);
        void audioRef.current.play();
      }
      if (pauseResumeResolverRef.current) {
        const res = pauseResumeResolverRef.current;
        pauseResumeResolverRef.current = null;
        res();
      }
    }
  }, [sections, runFromSection]);

  /**
   * Smart R rewind:
   * - If pressed during the reaction wait right after a section chime (`section_chime_wait`),
   *   steps back to the PREVIOUS section's chime (if sectionIdx > 0).
   * - Otherwise rewinds to the CURRENT section's chime.
   */
  const handleRewindR = useCallback(() => {
    if (!sections || sections.length === 0) return;
    if (phaseRef.current === 'ready') return;

    let targetIdx = sectionIdxRef.current;
    if (
      (phaseRef.current === 'section_chime_wait' || phaseRef.current === 'intro_wait') &&
      targetIdx > 0
    ) {
      targetIdx = targetIdx - 1;
    }
    void runFromSection(sections, targetIdx, 'section_chime');
  }, [sections, runFromSection]);

  /** K key: skip the current section and jump directly to the next section's chime */
  const handleSkipSectionK = useCallback(() => {
    if (!sections || sections.length === 0) return;
    if (phaseRef.current === 'ready' || phaseRef.current === 'finished') return;

    const nextIdx = sectionIdxRef.current + 1;
    if (nextIdx < sections.length) {
      void runFromSection(sections, nextIdx, 'section_chime');
    } else {
      abortPlayback();
      setPhase('finished');
      soundEngine.playComplete();
    }
  }, [sections, runFromSection, abortPlayback]);

  /** Ctrl+K: skip ONLY the current single line immediately (no chime/wait inside the same section) */
  const handleSkipLineCtrlK = useCallback(() => {
    if (!sections || sections.length === 0) return;
    if (phaseRef.current === 'ready' || phaseRef.current === 'finished') return;

    const sIdx = sectionIdxRef.current;
    const sec = sections[sIdx];
    const nextLineIdx = lineIdxRef.current + 1;

    if (sec && nextLineIdx < sec.lines.length) {
      void runFromSection(sections, sIdx, 'none', nextLineIdx);
    } else if (sIdx + 1 < sections.length) {
      void runFromSection(sections, sIdx + 1, 'section_chime', 0);
    } else {
      abortPlayback();
      setPhase('finished');
      soundEngine.playComplete();
    }
  }, [sections, runFromSection, abortPlayback]);

  /** Ctrl+R: instant zero-delay replay of ONLY the current single line (never steps back on rapid press) */
  const handleReplayLineCtrlR = useCallback(() => {
    if (!sections || sections.length === 0) return;
    if (phaseRef.current === 'ready') return;
    const sIdx = Math.min(sectionIdxRef.current, sections.length - 1);
    const lIdx = Math.min(lineIdxRef.current, sections[sIdx].lines.length - 1);
    void runFromSection(sections, sIdx, 'none', lIdx);
  }, [sections, runFromSection]);

  const handlePauseAudio = useCallback(() => {
    if (phaseRef.current === 'ready' || phaseRef.current === 'finished') return;
    if (!isPausedRef.current) {
      isPausedRef.current = true;
      setIsPaused(true);
      if (audioRef.current && !audioRef.current.paused) {
        audioRef.current.pause();
        setIsSpeakingAudio(false);
      }
    }
  }, []);

  const handlePlaySection = useCallback(
    (targetIdx: number) => {
      if (!sections || sections.length === 0) return;
      const clamped = Math.max(0, Math.min(sections.length - 1, targetIdx));
      void runFromSection(sections, clamped, 'section_chime', 0);
    },
    [sections, runFromSection]
  );

  const handlePlaySingleLine = useCallback(
    async (line: ExamLine) => {
      handlePauseAudio();
      stopPreviewAudio();
      setPreviewLineId(line.id);
      try {
        const src = await fetchAudioForLine(line);
        const audio = new Audio(src);
        previewAudioRef.current = audio;
        const source = attachAnalyser(audio);
        previewSourceRef.current = source;
        const cleanupPreview = () => {
          if (previewSourceRef.current === source) {
            try {
              source?.disconnect();
            } catch {
              // ignore
            }
            previewSourceRef.current = null;
          }
          if (previewAudioRef.current === audio) {
            previewAudioRef.current = null;
            setPreviewLineId(null);
          }
        };
        audio.onended = cleanupPreview;
        audio.onerror = cleanupPreview;
        await audio.play();
      } catch {
        setPreviewLineId(null);
      }
    },
    [fetchAudioForLine, handlePauseAudio, stopPreviewAudio, attachAnalyser]
  );

  const isAnyModalOpen = isModalOpen || generatorOpen || formatterOpen;

  // Soft-reset back to intake screen (preserving rawText & questions!) when double-clicking top Exam tab
  useEffect(() => {
    if (resetSignal === 0) return;
    abortPlayback();
    setSections(null);
    setPhase('ready');
    setIsPaused(false);
  }, [resetSignal, abortPlayback]);

  // Auto-pause (without losing script, sections, or quiz answers) when switching away to another tab
  useEffect(() => {
    if (!isActive) {
      stopPreviewAudio();
      if (phaseRef.current !== 'ready' && phaseRef.current !== 'finished' && !isPausedRef.current) {
        isPausedRef.current = true;
        setIsPaused(true);
        if (audioRef.current && !audioRef.current.paused) {
          audioRef.current.pause();
          setIsSpeakingAudio(false);
        }
      }
    }
  }, [isActive, stopPreviewAudio]);

  // Global rewind & instant single-line replay shortcuts (synced with Settings KeyBindings)
  useEffect(() => {
    const shouldRegister = Boolean(isActive && sections && !isAnyModalOpen);
    void window.echoAPI.exam.setGlobalRewind(
      shouldRegister,
      keybindings.rewind,
      keybindings.replay
    );
    if (!shouldRegister) return;

    const unsubRewind = window.echoAPI.onGlobalExamRewind(() => {
      handleRewindR();
    });
    const unsubReplayLine = window.echoAPI.onGlobalExamReplayLine(() => {
      handleReplayLineCtrlR();
    });

    return () => {
      unsubRewind();
      unsubReplayLine();
      void window.echoAPI.exam.setGlobalRewind(false);
    };
  }, [
    isActive,
    sections,
    isAnyModalOpen,
    keybindings.rewind,
    keybindings.replay,
    handleRewindR,
    handleReplayLineCtrlR,
  ]);

  // Local keyboard shortcuts in Exam Mode: playPause, skip (section), Ctrl+skip (single line)
  useEffect(() => {
    if (!isActive || isAnyModalOpen || !sections) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.repeat) return;

      if (matchesKeyBinding(e, keybindings.playPause)) {
        e.preventDefault();
        e.stopPropagation();
        handleTogglePlayPause();
        return;
      }

      const skipMain = keybindings.skip.split('+').pop() || 'KeyK';
      if (e.code === skipMain) {
        e.preventDefault();
        e.stopPropagation();
        if (e.ctrlKey || e.metaKey) {
          handleSkipLineCtrlK();
        } else {
          handleSkipSectionK();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    isActive,
    isAnyModalOpen,
    sections,
    keybindings.playPause,
    keybindings.skip,
    handleTogglePlayPause,
    handleSkipSectionK,
    handleSkipLineCtrlK,
  ]);

  const previewParsed = useMemo(() => parseExamScript(rawText), [rawText]);

  const handleLoadScript = useCallback(
    (overrideText?: string, overrideQuestions?: ExamQuestion[]) => {
      const sourceText = overrideText ?? rawText;
      const parsed = parseExamScript(sourceText);
      if (parsed.length === 0) return;
      abortPlayback();
      const sourceQuestions = overrideQuestions ?? questions;
      const validQuestions = sourceQuestions
        .filter((q) => q.sectionIndex >= 0 && q.sectionIndex < parsed.length)
        .map((q, idx) => ({ ...q, number: idx + 1 }));
      setQuestions(validQuestions);
      setSections(parsed);
      setSectionIdx(0);
      setLineIdx(0);
      setPhase('ready');
      setIsPaused(false);
      setShowTranscript(false);
    },
    [rawText, questions, abortPlayback]
  );

  const handleResetPlayback = useCallback(() => {
    abortPlayback();
    setSectionIdx(0);
    setLineIdx(0);
    setPhase('ready');
    setIsPaused(false);
    setShowTranscript(false);
  }, [abortPlayback]);

  const handleResetToIntake = () => {
    abortPlayback();
    setSections(null);
    setPhase('ready');
    setIsPaused(false);
  };

  const handleGenerateQuestionsForCurrent = async (enterAfter = false) => {
    const targetText = rawText.trim();
    if (!targetText || generatingQuestions) return;
    setGeneratingQuestions(true);
    setQuestionGenError(null);
    try {
      const res = await window.echoAPI.llm.generateExamQuestions(targetText);
      setQuestions(res.questions);
      soundEngine.playSubmit();
      if (enterAfter) {
        handleLoadScript(targetText, res.questions);
      }
    } catch (err: any) {
      setQuestionGenError(err?.message || '配题失败，请检查模型连接');
    } finally {
      setGeneratingQuestions(false);
    }
  };

  const handleRunFormatter = async () => {
    if (!formatterInput.trim() || formatterBusy) return;
    setFormatterBusy(true);
    setFormatterCopied(false);
    setFormatterHint('');
    try {
      const res = await window.echoAPI.llm.formatExamScript(formatterInput);
      setFormatterOutput(res.formatted);
      setFormatterHint(
        res.usedFallback ? '已通过智能规则无损转换完成' : '已通过本地 AI 转换完成'
      );
      soundEngine.playSelect();
    } catch {
      setFormatterHint('转换失败，请检查输入内容');
    } finally {
      setFormatterBusy(false);
    }
  };

  const handleCopyFormatted = async () => {
    if (!formatterOutput.trim()) return;
    try {
      await navigator.clipboard.writeText(formatterOutput);
      setFormatterCopied(true);
      soundEngine.playSelect();
      setTimeout(() => setFormatterCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleApplyFormatted = () => {
    if (!formatterOutput.trim()) return;
    setRawText(formatterOutput);
    setQuestions([]);
    setQuestionGenError(null);
    setFormatterOpen(false);
    soundEngine.playSubmit();
  };

  const handleMaterialGenerated = (
    text: string,
    generatedQuestions?: ExamQuestion[],
    autoEnter?: boolean
  ) => {
    setRawText(text);
    const nextQuestions = generatedQuestions || [];
    setQuestions(nextQuestions);
    setQuestionGenError(null);
    if (autoEnter && nextQuestions.length > 0) {
      handleLoadScript(text, nextQuestions);
    }
  };

  const generatorModal = (
    <MaterialGeneratorModal
      open={generatorOpen}
      mode="exam"
      weaknessCount={weaknessCount}
      onClose={() => setGeneratorOpen(false)}
      onGenerated={handleMaterialGenerated}
      onOpenPromptSettings={onOpenPromptSettings}
    />
  );

  // 1. Intake View
  if (!sections) {
    const totalLines = previewParsed.reduce((sum, s) => sum + s.lines.length, 0);
    const matchedQuestionCount = questions.filter(
      (q) => q.sectionIndex >= 0 && q.sectionIndex < previewParsed.length
    ).length;

    return (
      <div className="flex-1 flex items-center justify-center px-6 py-4">
        <div className="w-full max-w-2xl rounded-xl bg-[#14161B] border border-white/[0.08] p-6">
          <div className="flex items-start justify-between gap-4 mb-4">
            <div>
              <h2 className="text-[16px] font-semibold text-zinc-100 tracking-tight">
                实战听力导入
              </h2>
              <p className="text-[12.5px] text-zinc-400 mt-1">
                <code className="text-emerald-300/90 font-mono">W:</code> 女声、
                <code className="text-sky-300/90 font-mono">M:</code> 男声，单独一行{' '}
                <code className="text-amber-300/90 font-mono">$</code> 分段并响起提示音。
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setGeneratorOpen(true)}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/18 border border-emerald-500/25 text-[12px] text-emerald-300 transition-colors cursor-pointer"
              >
                <FilePlus2 className="w-3.5 h-3.5" />
                生成材料与题目
              </button>
              <button
                type="button"
                onClick={() => {
                  setFormatterOpen(true);
                  setFormatterCopied(false);
                  setFormatterHint('');
                }}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[12px] text-zinc-300 transition-colors cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-zinc-400" />
                格式整理
              </button>
              <button
                type="button"
                onClick={() => {
                  setRawText(SAMPLE_EXAM_TEXT);
                  setQuestions(SAMPLE_EXAM_QUESTIONS);
                  setQuestionGenError(null);
                }}
                className="px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[12px] text-zinc-300 transition-colors cursor-pointer"
              >
                填入示例
              </button>
            </div>
          </div>

          <textarea
            value={rawText}
            onChange={(e) => {
              const next = e.target.value;
              setRawText(next);
              if (!next.trim()) setQuestions([]);
            }}
            placeholder={`W: Hey Jim, are you still heading upstate?\nM: Actually, that fell through...\n$\nW: Next dialogue section...`}
            rows={9}
            className="w-full rounded-lg bg-[#0D0E11] border border-white/[0.08] focus:border-emerald-500/50 focus:outline-none px-3.5 py-3 text-[13.5px] leading-relaxed text-zinc-100 placeholder:text-zinc-600 resize-none font-mono select-text transition-colors"
          />

          {questionGenError && (
            <p role="alert" className="mt-2.5 text-[12px] text-amber-300">
              {questionGenError}
            </p>
          )}

          <div className="mt-4 flex items-center justify-between gap-4 flex-wrap">
            <div className="flex items-center gap-2 text-[12px] text-zinc-500 tabular-nums">
              <span>
                已识别{' '}
                <span className="text-zinc-300 font-mono">{previewParsed.length}</span> 段 ·{' '}
                <span className="text-zinc-300 font-mono">{totalLines}</span> 句
              </span>
              {matchedQuestionCount > 0 && (
                <>
                  <span className="text-zinc-700">·</span>
                  <span className="text-emerald-400/90">
                    已配 <span className="font-mono">{matchedQuestionCount}</span> 题
                  </span>
                  <button
                    type="button"
                    onClick={() => setQuestions([])}
                    className="text-[11px] text-zinc-500 hover:text-zinc-300 transition-colors cursor-pointer"
                  >
                    清除题目
                  </button>
                </>
              )}
            </div>

            <div className="flex items-center gap-2">
              {previewParsed.length > 0 && matchedQuestionCount === 0 && (
                <button
                  type="button"
                  disabled={generatingQuestions}
                  onClick={() => void handleGenerateQuestionsForCurrent(true)}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] disabled:opacity-50 border border-white/[0.09] text-[12.5px] text-zinc-200 transition-colors cursor-pointer disabled:cursor-wait"
                >
                  {generatingQuestions ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                      <span>正在配题…</span>
                    </>
                  ) : (
                    <>
                      <ListChecks className="w-3.5 h-3.5 text-emerald-400" />
                      <span>AI 配题并答题</span>
                    </>
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => handleLoadScript()}
                disabled={previewParsed.length === 0 || generatingQuestions}
                className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:bg-zinc-800 disabled:text-zinc-500 text-[#07130E] font-medium text-[13px] transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                <span>{matchedQuestionCount > 0 ? '进入沉浸答题' : '进入实战台'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Exam Transcript Format Converter Modal */}
        {formatterOpen && (
          <div
            onClick={() => setFormatterOpen(false)}
            className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-6"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-4xl max-h-[86vh] rounded-xl bg-[#14161B] border border-white/[0.09] shadow-[0_20px_60px_rgba(0,0,0,0.6)] flex flex-col overflow-hidden"
            >
              <div className="px-5 py-3.5 border-b border-white/[0.07] flex items-center justify-between">
                <div>
                  <div className="text-[14px] font-semibold text-zinc-100">
                    听力文本格式整理
                  </div>
                  <div className="text-[11.5px] text-zinc-500 mt-0.5">
                    去除 Text 1 / Text 2 等标题噪声，自动插入 $ 分段并规范 W:/M: 前缀
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setFormatterOpen(false)}
                  className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.06] transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-5 grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="flex flex-col gap-1.5">
                  <label className="text-[12px] text-zinc-400">原始文本</label>
                  <textarea
                    value={formatterInput}
                    onChange={(e) => setFormatterInput(e.target.value)}
                    placeholder={`直接粘贴原始文本，例如：\nText 1\nW: Hey Jim...\nM: Actually...\n\nText 2\nW: Dad, it's already Thursday...`}
                    rows={12}
                    className="flex-1 w-full rounded-lg bg-[#0D0E11] border border-white/[0.08] focus:border-emerald-500/50 focus:outline-none px-3.5 py-3 text-[13px] leading-relaxed text-zinc-200 placeholder:text-zinc-600 resize-none font-mono select-text"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[12px] text-zinc-400">整理结果（可直接微调）</label>
                    {formatterHint && (
                      <span className="text-[11px] text-emerald-400/90">{formatterHint}</span>
                    )}
                  </div>
                  <textarea
                    value={formatterOutput}
                    onChange={(e) => setFormatterOutput(e.target.value)}
                    placeholder="点击下方「开始整理」后，标准 W: / M: / $ 格式将显示在此处…"
                    rows={12}
                    className="flex-1 w-full rounded-lg bg-[#0D0E11] border border-white/[0.08] focus:border-emerald-500/50 focus:outline-none px-3.5 py-3 text-[13px] leading-relaxed text-emerald-100/90 placeholder:text-zinc-600 resize-none font-mono select-text"
                  />
                </div>
              </div>

              <div className="px-5 py-3.5 border-t border-white/[0.07] flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => void handleRunFormatter()}
                  disabled={!formatterInput.trim() || formatterBusy}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] disabled:opacity-40 border border-white/[0.1] text-[12.5px] font-medium text-zinc-100 transition-colors cursor-pointer disabled:cursor-not-allowed"
                >
                  {formatterBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                  ) : (
                    <SlidersHorizontal className="w-3.5 h-3.5 text-emerald-400" />
                  )}
                  <span>{formatterBusy ? '正在整理…' : '开始整理'}</span>
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyFormatted()}
                    disabled={!formatterOutput.trim()}
                    className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] disabled:opacity-40 border border-white/[0.08] text-[12.5px] text-zinc-200 transition-colors cursor-pointer disabled:cursor-not-allowed"
                  >
                    {formatterCopied ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        <span className="text-emerald-300">已复制</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-zinc-400" />
                        <span>复制</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleApplyFormatted}
                    disabled={!formatterOutput.trim()}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:bg-zinc-800 disabled:text-zinc-500 text-[#07130E] font-medium text-[12.5px] transition-colors cursor-pointer disabled:cursor-not-allowed"
                  >
                    <span>直接填入</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
        {generatorModal}
      </div>
    );
  }

  // 2A. Immersive Answering & Grading Stage (when questions are available)
  if (questions.length > 0) {
    return (
      <>
        <ExamQuizStage
          sections={sections}
          questions={questions}
          sectionIdx={sectionIdx}
          lineIdx={lineIdx}
          phase={phase}
          isPaused={isPaused}
          isSpeakingAudio={isSpeakingAudio}
          countdownLabel={countdownLabel}
          countdownProgress={countdownProgress}
          analyserRef={analyserRef}
          audioRef={audioRef}
          showTranscript={showTranscript}
          isInputBlocked={!isActive || isAnyModalOpen}
          previewLineId={previewLineId}
          onToggleTranscript={() => setShowTranscript((v) => !v)}
          onTogglePlayPause={handleTogglePlayPause}
          onRewindR={handleRewindR}
          onSkipSectionK={handleSkipSectionK}
          onPlaySection={handlePlaySection}
          onPlaySingleLine={(ln) => void handlePlaySingleLine(ln)}
          onPauseAudio={handlePauseAudio}
          onResetPlayback={handleResetPlayback}
          onBackToEdit={handleResetToIntake}
          onOpenGenerator={() => setGeneratorOpen(true)}
        />
        {generatorModal}
      </>
    );
  }

  // 2B. Classic Audio-Only Exam Stage View
  const currentSection = sections[sectionIdx] || sections[0];
  const currentLine = currentSection?.lines[lineIdx];
  const progressPct = Math.round(((sectionIdx + (phase === 'finished' ? 1 : 0)) / sections.length) * 100);

  const statusText = (() => {
    if (phase === 'ready') return '就绪 · 请手动开始（开始前会有两下提示音）';
    if (phase === 'finished') return '全部段落已播放完成';
    if (isPaused) return countdownLabel || '已暂停';
    if (countdownLabel) return countdownLabel;
    if (phase === 'playing') {
      if (currentLine?.speaker === 'W') return 'W · 女声朗读中';
      if (currentLine?.speaker === 'M') return 'M · 男声朗读中';
      return '默认音色朗读中';
    }
    return '播放中';
  })();

  return (
    <div className="flex-1 flex flex-col items-center justify-between px-8 pb-5 pt-4 overflow-hidden">
      {/* Top Progress & Controls Bar */}
      <div className="w-full max-w-4xl flex flex-col gap-2.5">
        <div className="flex items-center justify-between text-[12px] text-zinc-500">
          <div className="flex items-center gap-2.5">
            <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 text-[11px] font-medium">
              实战模式
            </span>
            <span className="font-mono text-zinc-400 tabular-nums">
              第 {Math.min(sectionIdx + 1, sections.length)} / {sections.length} 段
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={generatingQuestions}
              onClick={() => void handleGenerateQuestionsForCurrent(false)}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-500/10 hover:bg-emerald-500/18 disabled:opacity-50 border border-emerald-500/25 text-emerald-300 transition-colors cursor-pointer disabled:cursor-wait"
            >
              {generatingQuestions ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ListChecks className="w-3.5 h-3.5" />
              )}
              <span>{generatingQuestions ? '正在配题…' : 'AI 配题'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowSubtitle((v) => !v)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md border transition-colors cursor-pointer ${
                showSubtitle
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-[#14161B] hover:bg-[#1B1E25] border-white/[0.08] text-zinc-300'
              }`}
            >
              <Subtitles className="w-3.5 h-3.5" />
              <span>{showSubtitle ? '隐藏字幕' : '实时字幕'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowTranscript((v) => !v)}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#14161B] hover:bg-[#1B1E25] border border-white/[0.08] text-zinc-300 transition-colors cursor-pointer"
            >
              {showTranscript ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span>{showTranscript ? '隐藏原稿' : '查看原稿'}</span>
            </button>
            <button
              type="button"
              onClick={handleResetToIntake}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.05] transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>重新导入</span>
            </button>
          </div>
        </div>

        {/* Slim Section Progress Bar */}
        <div className="h-[3px] rounded-full bg-white/[0.06] overflow-hidden">
          <div
            className="h-full rounded-full bg-emerald-500/85 transition-all duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      {/* Main Center Stage */}
      <div className="relative flex-1 w-full max-w-4xl flex flex-col items-center justify-center gap-4 my-4 overflow-hidden">
        <div className="w-full max-w-xl rounded-xl bg-[#14161B] border border-white/[0.08] px-8 py-8 flex flex-col items-center gap-6">
          {/* Speaker & Phase Indicator */}
          <div className="flex items-center gap-2">
            {phase === 'playing' && currentLine && (
              <span
                className={`px-1.5 py-0.5 rounded text-[10.5px] font-mono border ${
                  currentLine.speaker === 'W'
                    ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300'
                    : currentLine.speaker === 'M'
                    ? 'bg-sky-500/10 border-sky-500/25 text-sky-300'
                    : 'bg-white/[0.05] border-white/[0.1] text-zinc-300'
                }`}
              >
                {currentLine.speaker === 'default' ? 'DEFAULT' : currentLine.speaker}
              </span>
            )}
            <span className="text-[13px] text-zinc-400 tabular-nums">{statusText}</span>
          </div>

          {/* Audio Rhythm Orb / Finished Mark */}
          {phase === 'finished' ? (
            <div className="w-11 h-11 rounded-lg bg-emerald-500/12 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <Check className="w-5 h-5" />
            </div>
          ) : (
            <AudioRhythmOrb
              analyserRef={analyserRef}
              isSpeaking={isSpeakingAudio && !isPaused}
              isPaused={isPaused}
              phase={phase}
              speaker={currentLine?.speaker ?? 'default'}
              countdownProgress={countdownProgress}
              onClick={handleTogglePlayPause}
            />
          )}

          {/* Primary Controls */}
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleTogglePlayPause}
              className="flex items-center gap-2 px-5 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#07130E] font-medium text-[13px] transition-colors cursor-pointer"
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
                  <span>继续播放</span>
                </>
              ) : (
                <>
                  <Pause className="w-3.5 h-3.5 fill-current" />
                  <span>暂停</span>
                </>
              )}
            </button>

            {phase !== 'ready' && (
              <>
                <button
                  type="button"
                  onClick={handleRewindR}
                  title="按 R 回到本段响铃；在响铃等待期内再按一次退到上一段"
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[12.5px] text-zinc-200 transition-colors cursor-pointer"
                >
                  <SkipBack className="w-3.5 h-3.5 text-zinc-400" />
                  <span>回退段首 ({formatKeyCode(keybindings.rewind)})</span>
                </button>
                {phase !== 'finished' && (
                  <button
                    type="button"
                    onClick={handleSkipSectionK}
                    title="跳过当前段，直接进入下一段"
                    className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[12.5px] text-zinc-200 transition-colors cursor-pointer"
                  >
                    <span>跳过本段 ({formatKeyCode(keybindings.skip)})</span>
                    <SkipForward className="w-3.5 h-3.5 text-zinc-400" />
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Optional Collapsible Transcript Drawer */}
        {showTranscript && (
          <div className="w-full max-w-xl max-h-[220px] overflow-y-auto rounded-xl bg-[#14161B] border border-white/[0.08] divide-y divide-white/[0.06] select-text">
            {sections.map((sec) => (
              <div
                key={sec.index}
                className={`px-4 py-3 transition-colors ${
                  sec.index === sectionIdx ? 'bg-emerald-500/[0.05]' : ''
                }`}
              >
                <div className="text-[10px] font-mono text-zinc-500 mb-1.5">
                  SECTION {sec.index + 1}
                </div>
                <div className="space-y-1.5">
                  {sec.lines.map((ln, idx) => {
                    const isCurrent = sec.index === sectionIdx && idx === lineIdx && phase === 'playing';
                    return (
                      <p
                        key={ln.id}
                        className={`text-[13px] leading-relaxed ${
                          isCurrent ? 'text-emerald-300' : 'text-zinc-300'
                        }`}
                      >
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
                        {ln.spokenText}
                      </p>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
        {/* Cinema-style floating live subtitle at bottom of classic stage */}
        <LiveSubtitle
          visible={showSubtitle}
          phase={phase}
          isPaused={isPaused}
          currentLine={currentLine}
          audioRef={audioRef}
        />
      </div>

      {/* Bottom Hint Bar */}
      <footer className="w-full max-w-4xl flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] text-zinc-500">
        <span>
          <kbd className="font-mono text-zinc-400">{formatKeyCode(keybindings.playPause)}</kbd> 播放 / 暂停
        </span>
        <span className="text-zinc-700">·</span>
        <span>
          <kbd className="font-mono text-zinc-400">{formatKeyCode(keybindings.rewind)}</kbd> 全局回退段首
        </span>
        <span className="text-zinc-700">·</span>
        <span>
          <kbd className="font-mono text-zinc-400">{formatKeyCode(keybindings.replay)}</kbd> 全局重播单句
        </span>
        <span className="text-zinc-700">·</span>
        <span>
          <kbd className="font-mono text-zinc-400">{formatKeyCode(keybindings.skip)}</kbd> 跳过本段
        </span>
        <span className="text-zinc-700">·</span>
        <span>
          <kbd className="font-mono text-zinc-400">Ctrl+{formatKeyCode(keybindings.skip)}</kbd> 跳过单句
        </span>
      </footer>
      {generatorModal}
    </div>
  );
};
