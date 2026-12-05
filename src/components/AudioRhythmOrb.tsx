import React, { useEffect, useRef } from 'react';
import type { ExamPhase, SpeakerRole } from './ExamMode';

interface AudioRhythmOrbProps {
  analyserRef: React.MutableRefObject<AnalyserNode | null>;
  isSpeaking: boolean;
  isPaused: boolean;
  phase: ExamPhase;
  speaker: SpeakerRole;
  countdownProgress: number | null;
  playbackShortcut: string;
  onClick?: () => void;
}

const LOGICAL_SIZE = 96;
const BASE_RADIUS = 32;
const CONTOUR_POINTS = 64;
const RHYTHM_BARS = 13;

interface GlassPalette {
  tint: string;
  light: string;
}

const GLASS_PALETTES: Record<'idle' | 'wait' | 'M' | 'W', GlassPalette> = {
  idle: { tint: '119, 129, 143', light: '222, 225, 231' },
  wait: { tint: '232, 162, 68', light: '253, 224, 153' },
  M: { tint: '65, 166, 221', light: '186, 230, 253' },
  W: { tint: '56, 190, 146', light: '167, 243, 208' },
};

function rgba(rgb: string, alpha: number) {
  return `rgba(${rgb}, ${alpha})`;
}

function buildLiquidPath(t: number, energy: number) {
  const amp = 0.011 + energy * 0.079;
  const pts: Array<{ x: number; y: number }> = [];

  for (let i = 0; i < CONTOUR_POINTS; i++) {
    const angle = (i / CONTOUR_POINTS) * Math.PI * 2;
    const w1 = Math.sin(angle * 3 + t * 2.2) * 0.54;
    const w2 = Math.cos(angle * 2 - t * 1.6) * 0.32;
    const w3 = Math.sin(angle * 5 + t * 3.3) * 0.14;
    const r = 1 + (w1 + w2 + w3) * amp;
    pts.push({
      x: Math.cos(angle) * r,
      y: Math.sin(angle) * r,
    });
  }

  const path = new Path2D();
  for (let i = 0; i < pts.length; i++) {
    const curr = pts[i];
    const next = pts[(i + 1) % pts.length];
    const midX = (curr.x + next.x) / 2;
    const midY = (curr.y + next.y) / 2;
    if (i === 0) {
      const prev = pts[pts.length - 1];
      path.moveTo((prev.x + curr.x) / 2, (prev.y + curr.y) / 2);
    }
    path.quadraticCurveTo(curr.x, curr.y, midX, midY);
  }
  path.closePath();
  return path;
}

function drawLiquidLayer(
  ctx: CanvasRenderingContext2D,
  level: number,
  tilt: number,
  tint: string,
  opacity: number
) {
  const body = ctx.createLinearGradient(-0.68, level - 0.18, 0.5, 0.97);
  body.addColorStop(0, rgba(tint, opacity));
  body.addColorStop(0.52, rgba(tint, opacity * 0.58));
  body.addColorStop(1, rgba(tint, 0));
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(-1.16, level + tilt);
  ctx.bezierCurveTo(-0.53, level - tilt * 2, 0.39, level + tilt * 1.7, 1.16, level - tilt);
  ctx.lineTo(1.16, 1.12);
  ctx.lineTo(-1.16, 1.12);
  ctx.closePath();
  ctx.fill();
}

function drawGlass(
  ctx: CanvasRenderingContext2D,
  center: number,
  radius: number,
  time: number,
  energy: number,
  palette: GlassPalette
) {
  ctx.save();
  ctx.translate(center, center);
  ctx.scale(radius, radius);

  const outline = buildLiquidPath(time, energy);
  ctx.save();
  ctx.clip(outline);

  const shell = ctx.createRadialGradient(-0.34, -0.48, 0.05, 0, 0, 1.08);
  shell.addColorStop(0, '#2d323a');
  shell.addColorStop(0.52, '#20242c');
  shell.addColorStop(1, '#121419');
  ctx.fillStyle = shell;
  ctx.fillRect(-1.11, -1.11, 2.22, 2.22);

  const rearSwell = Math.sin(time * 0.71);
  const frontSwell = Math.cos(time * 0.88);
  drawLiquidLayer(
    ctx,
    -0.09 + rearSwell * 0.1,
    0.23 + energy * 0.13 + frontSwell * 0.05,
    palette.tint,
    0.11 + energy * 0.09
  );
  drawLiquidLayer(
    ctx,
    0.24 + frontSwell * 0.12,
    -0.25 - energy * 0.15 + rearSwell * 0.06,
    palette.tint,
    0.14 + energy * 0.12
  );

  const tintX = 0.28 + rearSwell * 0.18;
  const tint = ctx.createRadialGradient(tintX, 0.54, 0, tintX, 0.54, 0.77);
  tint.addColorStop(0, rgba(palette.tint, 0.12 + energy * 0.15));
  tint.addColorStop(1, rgba(palette.tint, 0));
  ctx.fillStyle = tint;
  ctx.fillRect(-1.11, -1.11, 2.22, 2.22);
  ctx.restore();

  const rim = ctx.createLinearGradient(-0.72, -0.92, 0.53, 0.93);
  rim.addColorStop(0, 'rgba(216, 224, 238, 0.24)');
  rim.addColorStop(0.54, 'rgba(216, 224, 238, 0.08)');
  rim.addColorStop(1, rgba(palette.tint, 0.24 + energy * 0.1));
  ctx.strokeStyle = rim;
  ctx.lineWidth = 0.029;
  ctx.stroke(outline);
  ctx.restore();
}

export const AudioRhythmOrb: React.FC<AudioRhythmOrbProps> = ({
  analyserRef,
  isSpeaking,
  isPaused,
  phase,
  speaker,
  countdownProgress,
  playbackShortcut,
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
    const targetBars = new Float32Array(RHYTHM_BARS);
    const targetWave = new Float32Array(waveSamples.length);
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

      const isPlaying = speaking && !paused;
      const speakerPalette = curSpeaker === 'M' ? GLASS_PALETTES.M : GLASS_PALETTES.W;
      const palette = isWaitPhase
        ? GLASS_PALETTES.wait
        : isPlaying
          ? speakerPalette
          : GLASS_PALETTES.idle;

      let targetEnergy = 0;
      targetBars.fill(0);
      targetWave.fill(0);

      if (isPlaying) {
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

      ctx.clearRect(0, 0, LOGICAL_SIZE, LOGICAL_SIZE);
      const cx = LOGICAL_SIZE / 2;
      const cy = LOGICAL_SIZE / 2;
      const dynamicRadius = BASE_RADIUS + smoothEnergy * 3.8;
      drawGlass(ctx, cx, dynamicRadius, phaseTime, smoothEnergy, palette);

      if (isPlaying) {
        const spanW = dynamicRadius * 1.36;
        const leftX = cx - spanW / 2;

        const barFill = ctx.createLinearGradient(0, cy - 11.25, 0, cy + 11.25);
        barFill.addColorStop(0, rgba(palette.light, 0.34));
        barFill.addColorStop(0.5, rgba(palette.tint, 0.16));
        barFill.addColorStop(1, rgba(palette.light, 0.26));
        ctx.fillStyle = barFill;

        const stepX = spanW / (RHYTHM_BARS - 1);
        for (let i = 0; i < RHYTHM_BARS; i++) {
          const barH = 2.5 + smoothBars[i] * 20;
          const bx = leftX + i * stepX;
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

        drawWaveCurve(2.8, rgba(palette.tint, 0.18));
        drawWaveCurve(1.35, rgba(palette.light, 0.9));
        ctx.restore();
      } else if (!isWaitPhase) {
        ctx.fillStyle = rgba(palette.light, 0.8);
        ctx.beginPath();
        const triSize = 8;
        ctx.moveTo(cx - triSize * 0.4, cy - triSize * 0.7);
        ctx.lineTo(cx + triSize * 0.78, cy);
        ctx.lineTo(cx - triSize * 0.4, cy + triSize * 0.7);
        ctx.closePath();
        ctx.fill();
      } else {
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
        ctx.lineCap = 'round';
        ctx.strokeStyle = rgba(palette.light, 0.87);
        ctx.stroke();
        ctx.restore();
      }

      if (isWaitPhase && typeof cdProg === 'number') {
        const clamped = Math.max(0, Math.min(1, cdProg));
        const ringRadius = dynamicRadius + 5;
        ctx.save();
        ctx.strokeStyle = rgba(palette.tint, 0.16);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cx, cy, ringRadius, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = rgba(palette.light, 0.75);
        ctx.lineWidth = 1.35;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(
          cx,
          cy,
          ringRadius,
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
      title={`${isSpeaking && !isPaused ? '点击暂停' : '点击播放 / 继续'} (${playbackShortcut})`}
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
