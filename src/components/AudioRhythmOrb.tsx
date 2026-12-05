import React, { useEffect, useRef } from 'react';
import type { ExamPhase, SpeakerRole } from './ExamMode';

interface AudioRhythmOrbProps {
  analyserRef: React.MutableRefObject<AnalyserNode | null>;
  isSpeaking: boolean;
  isPaused: boolean;
  phase: ExamPhase;
  speaker: SpeakerRole;
  countdownProgress: number | null;
  onClick?: () => void;
}

const LOGICAL_SIZE = 96;
const BASE_RADIUS = 32;
const CONTOUR_POINTS = 64;
const RHYTHM_BARS = 13;

interface GlassPalette {
  blobA: string;
  blobB: string;
  rimBottom: string;
  waveMain: string;
  waveGlow: string;
  barFill: string;
  outerHalo: string;
}

function getGlassPalette(
  phase: ExamPhase,
  speaker: SpeakerRole,
  isSpeaking: boolean,
  isPaused: boolean
): GlassPalette {
  if (
    !isPaused &&
    (phase === 'think_pause' || phase === 'section_chime_wait' || phase === 'intro_wait')
  ) {
    return {
      blobA: 'rgba(251, 191, 36, 0.20)',
      blobB: 'rgba(217, 119, 6, 0.14)',
      rimBottom: 'rgba(251, 191, 36, 0.28)',
      waveMain: 'rgba(253, 230, 138, 0.85)',
      waveGlow: 'rgba(251, 191, 36, 0.22)',
      barFill: 'rgba(251, 191, 36, 0.26)',
      outerHalo: 'rgba(251, 191, 36, 0.06)',
    };
  }
  if (isSpeaking && !isPaused) {
    if (speaker === 'M') {
      return {
        blobA: 'rgba(56, 189, 248, 0.22)',
        blobB: 'rgba(14, 165, 233, 0.14)',
        rimBottom: 'rgba(56, 189, 248, 0.28)',
        waveMain: 'rgba(186, 230, 253, 0.90)',
        waveGlow: 'rgba(56, 189, 248, 0.24)',
        barFill: 'rgba(56, 189, 248, 0.28)',
        outerHalo: 'rgba(56, 189, 248, 0.07)',
      };
    }
    return {
      blobA: 'rgba(52, 211, 153, 0.22)',
      blobB: 'rgba(16, 185, 129, 0.14)',
      rimBottom: 'rgba(52, 211, 153, 0.28)',
      waveMain: 'rgba(167, 243, 208, 0.92)',
      waveGlow: 'rgba(52, 211, 153, 0.24)',
      barFill: 'rgba(52, 211, 153, 0.28)',
      outerHalo: 'rgba(52, 211, 153, 0.07)',
    };
  }
  return {
    blobA: 'rgba(52, 211, 153, 0.08)',
    blobB: 'rgba(113, 113, 122, 0.08)',
    rimBottom: 'rgba(255, 255, 255, 0.09)',
    waveMain: 'rgba(212, 212, 216, 0.65)',
    waveGlow: 'rgba(255, 255, 255, 0.10)',
    barFill: 'rgba(255, 255, 255, 0.12)',
    outerHalo: 'rgba(0, 0, 0, 0)',
  };
}

function buildLiquidPath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  t: number,
  energy: number
) {
  const amp = 0.35 + energy * 2.8;
  const pts: Array<{ x: number; y: number }> = [];

  for (let i = 0; i < CONTOUR_POINTS; i++) {
    const angle = (i / CONTOUR_POINTS) * Math.PI * 2;
    const w1 = Math.sin(angle * 3 + t * 2.2) * 0.54;
    const w2 = Math.cos(angle * 2 - t * 1.6) * 0.32;
    const w3 = Math.sin(angle * 5 + t * 3.3) * 0.14;
    const r = radius + (w1 + w2 + w3) * amp;
    pts.push({
      x: cx + Math.cos(angle) * r,
      y: cy + Math.sin(angle) * r,
    });
  }

  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    const curr = pts[i];
    const next = pts[(i + 1) % pts.length];
    const midX = (curr.x + next.x) / 2;
    const midY = (curr.y + next.y) / 2;
    if (i === 0) {
      const prev = pts[pts.length - 1];
      ctx.moveTo((prev.x + curr.x) / 2, (prev.y + curr.y) / 2);
    }
    ctx.quadraticCurveTo(curr.x, curr.y, midX, midY);
  }
  ctx.closePath();
}

export const AudioRhythmOrb: React.FC<AudioRhythmOrbProps> = ({
  analyserRef,
  isSpeaking,
  isPaused,
  phase,
  speaker,
  countdownProgress,
  onClick,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const propsRef = useRef({ isSpeaking, isPaused, phase, speaker, countdownProgress });
  propsRef.current = { isSpeaking, isPaused, phase, speaker, countdownProgress };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = LOGICAL_SIZE * dpr;
    canvas.height = LOGICAL_SIZE * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const smoothBars = new Float32Array(RHYTHM_BARS);
    const waveSamples = new Float32Array(28);
    let freqBuf: Uint8Array<ArrayBuffer> | null = null;
    let timeBuf: Uint8Array<ArrayBuffer> | null = null;

    let smoothEnergy = 0;
    let phaseTime = 0;
    let lastNow = performance.now();
    let rafId = 0;

    const draw = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.004, (now - lastNow) / 1000));
      lastNow = now;

      const {
        isSpeaking: speaking,
        isPaused: paused,
        phase: curPhase,
        speaker: curSpeaker,
        countdownProgress: cdProg,
      } = propsRef.current;

      const isWaitPhase =
        !paused &&
        (curPhase === 'think_pause' ||
          curPhase === 'section_chime_wait' ||
          curPhase === 'intro_wait');

      const palette = getGlassPalette(curPhase, curSpeaker, speaking, paused);

      // 1. Sample real-time audio amplitude, rhythm bars, and wave samples
      let targetEnergy = 0;
      const targetBars = new Float32Array(RHYTHM_BARS);
      const targetWave = new Float32Array(waveSamples.length);

      if (speaking && !paused) {
        const analyser = analyserRef.current;
        let hasLiveSignal = false;

        if (analyser) {
          if (!freqBuf || freqBuf.length !== analyser.frequencyBinCount) {
            freqBuf = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
          }
          if (!timeBuf || timeBuf.length !== analyser.fftSize) {
            timeBuf = new Uint8Array(new ArrayBuffer(analyser.fftSize));
          }
          analyser.getByteFrequencyData(freqBuf);
          analyser.getByteTimeDomainData(timeBuf);

          let sumSq = 0;
          for (let i = 0; i < timeBuf.length; i++) {
            const v = (timeBuf[i] - 128) / 128;
            sumSq += v * v;
          }
          const rms = Math.sqrt(sumSq / timeBuf.length);
          targetEnergy = Math.min(1, rms * 3.4);

          const halfBars = Math.floor(RHYTHM_BARS / 2);
          const usableBins = Math.min(26, freqBuf.length - 1);
          for (let offset = 0; offset <= halfBars; offset++) {
            const norm = offset / halfBars;
            const binIdx = Math.min(freqBuf.length - 1, 1 + Math.floor(norm * (usableBins - 1)));
            const raw = freqBuf[binIdx] / 255;
            if (raw > 0.015) hasLiveSignal = true;
            const bell = 1 - 0.55 * norm * norm;
            const val = Math.min(1, Math.pow(raw, 0.85) * 1.12 * bell);
            targetBars[halfBars - offset] = val;
            targetBars[halfBars + offset] = val;
          }

          for (let i = 0; i < targetWave.length; i++) {
            const srcIdx = Math.floor((i / (targetWave.length - 1)) * (timeBuf.length - 1));
            const raw = (timeBuf[srcIdx] - 128) / 128;
            if (Math.abs(raw) > 0.015) hasLiveSignal = true;
            targetWave[i] = Math.max(-1, Math.min(1, raw * 2.1));
          }
        }

        // Fallback cadence if Web Speech API is active
        if (!hasLiveSignal) {
          const t = now * 0.001;
          const cadence =
            0.34 + 0.26 * Math.sin(t * 7.2) + 0.16 * Math.sin(t * 11.4 + 1.2);
          targetEnergy = Math.max(0.1, Math.min(0.8, cadence));
          const halfBars = Math.floor(RHYTHM_BARS / 2);
          for (let offset = 0; offset <= halfBars; offset++) {
            const norm = offset / halfBars;
            const bell = 1 - 0.6 * norm * norm;
            const val = Math.max(
              0.08,
              Math.min(1, targetEnergy * bell * (0.6 + 0.4 * Math.sin(t * 9 - offset * 0.7)))
            );
            targetBars[halfBars - offset] = val;
            targetBars[halfBars + offset] = val;
          }
          for (let i = 0; i < targetWave.length; i++) {
            const p = i / (targetWave.length - 1);
            targetWave[i] = Math.sin(p * Math.PI * 3 + t * 9.2) * targetEnergy * 0.6;
          }
        }
      } else if (isWaitPhase) {
        targetEnergy = 0.14 + 0.06 * Math.sin(now * 0.004);
      }

      smoothEnergy += (targetEnergy - smoothEnergy) * (targetEnergy > smoothEnergy ? 0.25 : 0.12);
      phaseTime += dt * (0.95 + smoothEnergy * 1.9);

      for (let i = 0; i < RHYTHM_BARS; i++) {
        const rate = targetBars[i] > smoothBars[i] ? 0.34 : 0.15;
        smoothBars[i] += (targetBars[i] - smoothBars[i]) * rate;
      }
      for (let i = 0; i < waveSamples.length; i++) {
        waveSamples[i] += (targetWave[i] - waveSamples[i]) * 0.34;
      }

      // 2. Render Matte Smoked Dark Glass Orb (native to #0D0E11 / #14161B)
      ctx.clearRect(0, 0, LOGICAL_SIZE, LOGICAL_SIZE);
      const cx = LOGICAL_SIZE / 2;
      const cy = LOGICAL_SIZE / 2;
      const dynamicRadius = BASE_RADIUS + smoothEnergy * 3.8;

      // Very understated outer ambient halo
      if (palette.outerHalo !== 'rgba(0, 0, 0, 0)') {
        const haloGrad = ctx.createRadialGradient(
          cx,
          cy,
          dynamicRadius * 0.72,
          cx,
          cy,
          dynamicRadius + 10
        );
        haloGrad.addColorStop(0, palette.outerHalo);
        haloGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = haloGrad;
        ctx.beginPath();
        ctx.arc(cx, cy, dynamicRadius + 10, 0, Math.PI * 2);
        ctx.fill();
      }

      // Organic liquid glass contour & clipped interior
      ctx.save();
      buildLiquidPath(ctx, cx, cy, dynamicRadius, phaseTime, smoothEnergy);

      // Matte smoked dark glass fill matching #14161B surface
      const baseGrad = ctx.createRadialGradient(
        cx - dynamicRadius * 0.22,
        cy - dynamicRadius * 0.25,
        2,
        cx,
        cy,
        dynamicRadius * 1.05
      );
      baseGrad.addColorStop(0, 'rgba(36, 41, 50, 0.86)');
      baseGrad.addColorStop(0.65, 'rgba(20, 22, 27, 0.92)');
      baseGrad.addColorStop(1, 'rgba(13, 14, 17, 0.96)');
      ctx.fillStyle = baseGrad;
      ctx.fill();

      ctx.clip();

      // Subtle drifting frosted internal fluid tints
      const drift1X = cx + Math.cos(phaseTime * 0.8) * (8 + smoothEnergy * 6);
      const drift1Y = cy + Math.sin(phaseTime * 0.7) * (8 + smoothEnergy * 5);
      const g1 = ctx.createRadialGradient(
        drift1X,
        drift1Y,
        2,
        drift1X,
        drift1Y,
        dynamicRadius * 0.95
      );
      g1.addColorStop(0, palette.blobA);
      g1.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = g1;
      ctx.fillRect(0, 0, LOGICAL_SIZE, LOGICAL_SIZE);

      const drift2X = cx + Math.cos(-phaseTime * 0.6 + 2.2) * (10 + smoothEnergy * 5);
      const drift2Y = cy + Math.sin(-phaseTime * 0.85 + 1.3) * (9 + smoothEnergy * 4);
      const g2 = ctx.createRadialGradient(
        drift2X,
        drift2Y,
        2,
        drift2X,
        drift2Y,
        dynamicRadius * 0.85
      );
      g2.addColorStop(0, palette.blobB);
      g2.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = g2;
      ctx.fillRect(0, 0, LOGICAL_SIZE, LOGICAL_SIZE);

      // 3. Live Rhythm / Waveform across the orb face
      if (speaking && !paused) {
        const spanW = dynamicRadius * 1.36;
        const leftX = cx - spanW / 2;

        // Subtle cadence bars
        const stepX = spanW / (RHYTHM_BARS - 1);
        for (let i = 0; i < RHYTHM_BARS; i++) {
          const barH = 2.5 + smoothBars[i] * 20;
          const bx = leftX + i * stepX;
          ctx.fillStyle = palette.barFill;
          ctx.beginPath();
          ctx.roundRect(bx - 0.85, cy - barH / 2, 1.7, barH, 1);
          ctx.fill();
        }

        // Crisp voice rhythm curve
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        const drawWaveCurve = (width: number, stroke: string) => {
          ctx.beginPath();
          for (let i = 0; i < waveSamples.length; i++) {
            const p = i / (waveSamples.length - 1);
            const env = Math.sin(p * Math.PI);
            const x = leftX + p * spanW;
            const y = cy + waveSamples[i] * 14 * env;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.lineWidth = width;
          ctx.strokeStyle = stroke;
          ctx.stroke();
        };

        drawWaveCurve(3.4, palette.waveGlow);
        drawWaveCurve(1.4, palette.waveMain);
        ctx.restore();
      } else if (!isWaitPhase) {
        // Minimal Play icon inside smoked glass
        ctx.save();
        ctx.fillStyle = 'rgba(228, 228, 231, 0.78)';
        ctx.beginPath();
        const triSize = 8;
        ctx.moveTo(cx - triSize * 0.4, cy - triSize * 0.7);
        ctx.lineTo(cx + triSize * 0.78, cy);
        ctx.lineTo(cx - triSize * 0.4, cy + triSize * 0.7);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      } else {
        // Calm subtle amber wave during countdown wait
        ctx.save();
        const spanW = dynamicRadius * 1.05;
        ctx.beginPath();
        for (let i = 0; i <= 20; i++) {
          const p = i / 20;
          const env = Math.sin(p * Math.PI);
          const x = cx - spanW / 2 + p * spanW;
          const y = cy + Math.sin(p * Math.PI * 2 + phaseTime * 2.2) * 2 * env;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = palette.waveMain;
        ctx.stroke();
        ctx.restore();
      }

      // Whisper-soft matte top sheen (restrained — blends into dark UI without glossy marble glare)
      const satinGrad = ctx.createLinearGradient(
        cx,
        cy - dynamicRadius,
        cx,
        cy - dynamicRadius * 0.1
      );
      satinGrad.addColorStop(0, 'rgba(255, 255, 255, 0.09)');
      satinGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = satinGrad;
      ctx.fillRect(0, 0, LOGICAL_SIZE, LOGICAL_SIZE);

      ctx.restore();

      // Restrained hairline glass rim matching EchoDrill border/[0.08–0.16]
      const rimGrad = ctx.createLinearGradient(
        cx - dynamicRadius,
        cy - dynamicRadius,
        cx + dynamicRadius,
        cy + dynamicRadius
      );
      rimGrad.addColorStop(0, 'rgba(255, 255, 255, 0.16)');
      rimGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0.07)');
      rimGrad.addColorStop(1, palette.rimBottom);

      buildLiquidPath(ctx, cx, cy, dynamicRadius, phaseTime, smoothEnergy);
      ctx.strokeStyle = rimGrad;
      ctx.lineWidth = 1;
      ctx.stroke();

      // Circular countdown ring during think/chime wait
      if (isWaitPhase && typeof cdProg === 'number') {
        const clamped = Math.max(0, Math.min(1, cdProg));
        ctx.save();
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.72)';
        ctx.lineWidth = 1.5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(
          cx,
          cy,
          dynamicRadius + 4.5,
          -Math.PI / 2,
          -Math.PI / 2 + Math.PI * 2 * clamped
        );
        ctx.stroke();
        ctx.restore();
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [analyserRef]);

  return (
    <button
      type="button"
      onClick={onClick}
      title={isSpeaking && !isPaused ? '点击暂停 (Space)' : '点击播放 / 继续 (Space)'}
      className="group relative flex items-center justify-center rounded-full transition-transform duration-200 hover:scale-[1.03] active:scale-[0.98] cursor-pointer focus:outline-none"
    >
      <canvas
        ref={canvasRef}
        style={{ width: LOGICAL_SIZE, height: LOGICAL_SIZE }}
        className="block"
      />
    </button>
  );
};
