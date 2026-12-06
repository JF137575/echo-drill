import React, { useEffect, useMemo, useState } from 'react';
import type { ExamLine, ExamPhase } from './ExamMode';
import { DictionaryWords, type DictionaryLookupHandler } from './DictionaryLookup';

interface LiveSubtitleProps {
  visible: boolean;
  phase: ExamPhase;
  isPaused: boolean;
  currentLine: ExamLine | undefined;
  audioRef: React.MutableRefObject<HTMLAudioElement | null>;
  onDictionaryLookup?: DictionaryLookupHandler;
}

interface TimedWord {
  text: string;
  start: number;
  end: number;
}

interface SubtitleCue {
  start: number;
  end: number;
  words: TimedWord[];
}

const MAX_CUE_CHARS = 58;

function splitLongSegment(segment: string): string[] {
  const trimmed = segment.trim();
  if (!trimmed) return [];
  if (trimmed.length <= MAX_CUE_CHARS) return [trimmed];

  // Try splitting cleanly on commas / colons first
  const commaParts = trimmed
    .split(/(?<=[,;:])\s+/)
    .map((p) => p.trim())
    .filter(Boolean);

  const grouped: string[] = [];
  for (const part of commaParts) {
    if (part.length <= MAX_CUE_CHARS) {
      if (
        grouped.length > 0 &&
        grouped[grouped.length - 1].length + 1 + part.length <= MAX_CUE_CHARS
      ) {
        grouped[grouped.length - 1] = `${grouped[grouped.length - 1]} ${part}`;
      } else {
        grouped.push(part);
      }
    } else {
      // Split long clause into balanced chunks by words
      const words = part.split(/\s+/).filter(Boolean);
      const chunkCount = Math.max(2, Math.ceil(part.length / (MAX_CUE_CHARS - 6)));
      const targetLen = part.length / chunkCount;
      let cur = '';
      for (const w of words) {
        if (cur && cur.length + 1 + w.length > targetLen && grouped.length < 20) {
          grouped.push(cur);
          cur = w;
        } else {
          cur = cur ? `${cur} ${w}` : w;
        }
      }
      if (cur) grouped.push(cur);
    }
  }

  return grouped.length > 0 ? grouped : [trimmed];
}

function buildSubtitleCues(text: string): SubtitleCue[] {
  const clean = text.trim();
  if (!clean) return [];

  // Split at sentence endings and em-dashes first
  const sentences = clean
    .split(/(?<=[.?!;])\s+|\s*—\s*|\s+--\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const rawChunks: string[] = [];
  for (const sentence of sentences) {
    rawChunks.push(...splitLongSegment(sentence));
  }

  // Merge tiny trailing fragments (< 14 chars) into previous chunk if room allows
  const chunks: string[] = [];
  for (const ch of rawChunks) {
    if (
      chunks.length > 0 &&
      ch.length < 14 &&
      chunks[chunks.length - 1].length + 1 + ch.length <= MAX_CUE_CHARS + 10
    ) {
      chunks[chunks.length - 1] = `${chunks[chunks.length - 1]} ${ch}`;
    } else {
      chunks.push(ch);
    }
  }

  // Assign character + punctuation pause weights to every word across all chunks
  const chunkWords = chunks.map((ch) =>
    ch
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => {
        const base = Math.max(2, w.replace(/[^a-zA-Z0-9]/g, '').length);
        const pauseBonus = /[.?!]$/.test(w) ? 6 : /[,;:—]$/.test(w) ? 3 : 0;
        return { text: w, weight: base + 1.2 + pauseBonus };
      })
  );

  const totalWeight = chunkWords.reduce(
    (sum, words) => sum + words.reduce((s, w) => s + w.weight, 0),
    0
  );
  if (totalWeight <= 0) return [];

  let cursor = 0;
  return chunkWords.map((words) => {
    const timedWords: TimedWord[] = words.map((w) => {
      const start = cursor / totalWeight;
      cursor += w.weight;
      const end = cursor / totalWeight;
      return { text: w.text, start, end };
    });
    return {
      start: timedWords[0]?.start ?? 0,
      end: timedWords[timedWords.length - 1]?.end ?? 1,
      words: timedWords,
    };
  });
}

export const LiveSubtitle: React.FC<LiveSubtitleProps> = ({
  visible,
  phase,
  isPaused,
  currentLine,
  audioRef,
  onDictionaryLookup,
}) => {
  const cues = useMemo(
    () => (currentLine ? buildSubtitleCues(currentLine.spokenText) : []),
    [currentLine]
  );

  const [pos, setPos] = useState<{ cueIdx: number; wordIdx: number }>({
    cueIdx: 0,
    wordIdx: 0,
  });

  const isActiveLine = Boolean(
    visible && currentLine && cues.length > 0 && (phase === 'playing' || phase === 'line_gap')
  );

  // Reset to start whenever line changes
  useEffect(() => {
    setPos({ cueIdx: 0, wordIdx: 0 });
  }, [currentLine?.id]);

  // Sync cue & active word smoothly with HTMLAudioElement clock (only re-renders on word change)
  useEffect(() => {
    if (!isActiveLine) return;
    if (phase === 'line_gap') {
      const lastCueIdx = cues.length - 1;
      const lastWordIdx = Math.max(0, cues[lastCueIdx].words.length - 1);
      setPos({ cueIdx: lastCueIdx, wordIdx: lastWordIdx });
      return;
    }

    let rafId = 0;
    const startTs = performance.now();
    // Estimated duration fallback if audio.duration is unavailable (e.g., Web Speech fallback)
    const estDurationSec = Math.max(
      1.4,
      ((currentLine?.spokenText.split(/\s+/).length || 8) / 2.8)
    );

    const tick = (now: number) => {
      const audio = audioRef.current;
      let progress = 0;

      if (audio && Number.isFinite(audio.duration) && audio.duration > 0) {
        progress = Math.max(0, Math.min(1, audio.currentTime / audio.duration));
      } else if (!isPaused) {
        progress = Math.max(0, Math.min(1, (now - startTs) / 1000 / estDurationSec));
      }

      // Find matching cue & word
      let cueIdx = cues.length - 1;
      for (let i = 0; i < cues.length; i++) {
        if (progress <= cues[i].end || i === cues.length - 1) {
          cueIdx = i;
          break;
        }
      }
      const cue = cues[cueIdx];
      let wordIdx = cue.words.length - 1;
      for (let j = 0; j < cue.words.length; j++) {
        if (progress <= cue.words[j].end || j === cue.words.length - 1) {
          wordIdx = j;
          break;
        }
      }

      setPos((prev) =>
        prev.cueIdx === cueIdx && prev.wordIdx === wordIdx ? prev : { cueIdx, wordIdx }
      );

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isActiveLine, phase, isPaused, cues, audioRef, currentLine?.spokenText]);

  const activeCue = cues[pos.cueIdx] || cues[0];
  const show = isActiveLine && Boolean(activeCue);

  return (
    <div
      aria-live="polite"
      className={`pointer-events-none absolute inset-x-0 bottom-5 z-20 flex justify-center px-6 transition-all duration-200 ${
        show ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-1.5'
      }`}
    >
      {activeCue && currentLine && (
        <div className={`max-w-2xl rounded-lg bg-[#090A0D]/82 backdrop-blur-md px-5 py-2 shadow-[0_8px_28px_rgba(0,0,0,0.55)] ring-1 ring-white/[0.06] ${show && onDictionaryLookup ? 'pointer-events-auto' : ''}`}>
          <p className="text-[16.5px] sm:text-[17.5px] leading-snug tracking-[0.008em] text-center">
            {currentLine.speaker !== 'default' && (
              <span
                className={`inline-block mr-2.5 font-mono text-[12px] align-baseline ${
                  currentLine.speaker === 'W' ? 'text-emerald-400/85' : 'text-sky-400/85'
                }`}
              >
                {currentLine.speaker}
              </span>
            )}
            {activeCue.words.map((w, idx) => (
              <React.Fragment key={`${pos.cueIdx}_${idx}`}>
                <span
                  className={`transition-colors duration-150 ${
                    idx <= pos.wordIdx ? 'text-zinc-50' : 'text-zinc-400/70'
                  }`}
                >
                  <DictionaryWords text={w.text} onLookup={show ? onDictionaryLookup : undefined} />
                </span>
                {idx < activeCue.words.length - 1 ? ' ' : ''}
              </React.Fragment>
            ))}
          </p>
        </div>
      )}
    </div>
  );
};
