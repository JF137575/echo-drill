import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Volume2, Check, RotateCcw } from 'lucide-react';
import { DrillItem, KeyBindings, SemanticUnit, TTSSettings } from '../types';
import { formatKeyCode, matchesKeyBinding } from '../utils/keymatch';
import { soundEngine } from '../utils/sound';
import { getVoiceForSpeaker } from '../utils/tts';

interface PracticeStageProps {
  item: DrillItem;
  ttsSettings: TTSSettings;
  keybindings: KeyBindings;
  isModalOpen: boolean;
  onSubmit: (
    selectedKeys: string[],
    selectedMeta: Array<{ text: string; normalized: string; unit_type: 'word' | 'phrase' }>
  ) => void;
  onExitReading?: () => void;
  exitLabel?: string;
  bufferHint?: string;
}

/** Canonical selection key: discontinuous phrases share group_id; normal units use unit.id */
function getToggleGroupKey(unit: SemanticUnit): string {
  return unit.group_id ? `grp:${unit.group_id}` : `unit:${unit.id}`;
}

/** Build phrase text from ordered unit IDs; inserts " ... " if separated by unselected words */
function buildCustomGroupPhrase(allUnits: SemanticUnit[], memberIds: string[]): string {
  const memberSet = new Set(memberIds);
  const nonPunct = allUnits.filter((u) => !u.isPunctuation);
  const segments: string[] = [];
  let currentRun: string[] = [];

  for (const u of nonPunct) {
    if (memberSet.has(u.id)) {
      currentRun.push(u.surface.trim());
    } else if (currentRun.length > 0) {
      segments.push(currentRun.join(' '));
      currentRun = [];
    }
  }
  if (currentRun.length > 0) {
    segments.push(currentRun.join(' '));
  }
  return segments.join(' ... ');
}

export const PracticeStage: React.FC<PracticeStageProps> = ({
  item,
  ttsSettings,
  keybindings,
  isModalOpen,
  onSubmit,
  onExitReading,
  exitLabel,
  bufferHint,
}) => {
  const [phase, setPhase] = useState<'masked' | 'revealed'>('masked');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [customGroups, setCustomGroups] = useState<Record<string, string[]>>({});
  const [rightDragPreviewIds, setRightDragPreviewIds] = useState<Set<string>>(new Set());
  const [hoveredGroupKey, setHoveredGroupKey] = useState<string | null>(null);
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const matchingTTS = (item.ttsProvider ?? 'edge_neural') === ttsSettings.provider;
  const prefetchedAudio = matchingTTS ? item.audioBase64 : undefined;
  const voiceId = (matchingTTS && item.voiceId) || getVoiceForSpeaker(ttsSettings, item.speaker);
  const audioSrcCacheRef = useRef(prefetchedAudio);
  const audioRequestRef = useRef(0);
  const dragModeRef = useRef<'none' | 'left-toggle' | 'right-group'>('none');
  const visitedSetRef = useRef<Set<string>>(new Set());
  const rightDragIdsRef = useRef<Set<string>>(new Set());
  const groupSeqRef = useRef(0);
  const phaseRef = useRef(phase);
  const selectedIdsRef = useRef(selectedIds);
  const customGroupsRef = useRef(customGroups);
  const submitLockRef = useRef(false);

  phaseRef.current = phase;
  selectedIdsRef.current = selectedIds;
  customGroupsRef.current = customGroups;

  // Map unit.id -> custom group ID for O(1) lookup
  const unitToCustomGroup = useMemo(() => {
    const map = new Map<string, string>();
    for (const [gid, ids] of Object.entries(customGroups)) {
      for (const id of ids) map.set(id, gid);
    }
    return map;
  }, [customGroups]);

  // Number custom groups 1, 2, 3... for subtle visual badge
  const customGroupIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    Object.keys(customGroups).forEach((gid, idx) => map.set(gid, idx + 1));
    return map;
  }, [customGroups]);

  // Reset state whenever the drill item changes
  useEffect(() => {
    setPhase('masked');
    setSelectedIds(new Set());
    setCustomGroups({});
    setRightDragPreviewIds(new Set());
    setHoveredGroupKey(null);
    dragModeRef.current = 'none';
    visitedSetRef.current.clear();
    rightDragIdsRef.current.clear();
    groupSeqRef.current = 0;
    submitLockRef.current = false;

  }, [item.id]);

  useEffect(() => {
    audioSrcCacheRef.current = prefetchedAudio;
    setAudioError(null);
    setIsPlayingAudio(false);
    return () => {
      audioRequestRef.current++;
      audioRef.current?.pause();
      audioRef.current = null;
    };
  }, [item.id, prefetchedAudio, ttsSettings.provider, voiceId]);

  // Fallback browser speechSynthesis if TTS fails
  const speakFallback = useCallback((text: string) => {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'en-US';
    utter.onstart = () => setIsPlayingAudio(true);
    utter.onend = () => setIsPlayingAudio(false);
    utter.onerror = () => setIsPlayingAudio(false);
    window.speechSynthesis.speak(utter);
  }, []);

  const playAudio = useCallback(async () => {
    const requestId = ++audioRequestRef.current;
    try {
      setAudioError(null);
      let src = audioSrcCacheRef.current;
      if (!src) {
        src = await window.echoAPI.tts.synthesize(item.text, voiceId);
        if (requestId !== audioRequestRef.current) return;
        audioSrcCacheRef.current = src;
      }

      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      } else {
        audioRef.current = new Audio(src);
      }

      if (audioRef.current.src !== src) {
        audioRef.current.src = src;
      }

      audioRef.current.onended = () => setIsPlayingAudio(false);
      audioRef.current.onerror = () => {
        setIsPlayingAudio(false);
        speakFallback(item.text);
      };

      setIsPlayingAudio(true);
      await audioRef.current.play();
    } catch {
      if (requestId !== audioRequestRef.current) return;
      setIsPlayingAudio(false);
      setAudioError('神经语音暂不可用，已切换本地兜底发声');
      speakFallback(item.text);
    }
  }, [item.text, voiceId, speakFallback]);

  // Auto-play once when entering a new item in masked mode
  useEffect(() => {
    const timer = setTimeout(() => {
      void playAudio();
    }, 120);
    return () => clearTimeout(timer);
  }, [item.id, playAudio]);

  // Left-click / left-drag action on a unit:
  // - If unit belongs to a custom group -> deselect & dissolve the entire custom group immediately,
  //   marking all its former members in visitedSet so this drag doesn't re-select them.
  // - Otherwise -> toggle the unit (and any AI discontinuous siblings sharing group_id).
  const applyLeftInteract = useCallback(
    (unit: SemanticUnit) => {
      if (unit.isPunctuation) return;

      // Check custom group first
      const currentGroups = customGroupsRef.current;
      let matchedCustomGid: string | null = null;
      for (const [gid, ids] of Object.entries(currentGroups)) {
        if (ids.includes(unit.id)) {
          matchedCustomGid = gid;
          break;
        }
      }

      if (matchedCustomGid) {
        const memberIds = currentGroups[matchedCustomGid] || [];
        // Mark all dissolved members as visited during this drag gesture so they don't immediately re-toggle
        for (const mid of memberIds) {
          visitedSetRef.current.add(`unit:${mid}`);
          const mUnit = item.units.find((u) => u.id === mid);
          if (mUnit) visitedSetRef.current.add(getToggleGroupKey(mUnit));
        }

        const nextGroups = { ...currentGroups };
        delete nextGroups[matchedCustomGid];
        customGroupsRef.current = nextGroups;
        setCustomGroups(nextGroups);

        setSelectedIds((prev) => {
          const next = new Set(prev);
          memberIds.forEach((id) => next.delete(id));
          return next;
        });
        soundEngine.playDeselect();
        return;
      }

      // Standard toggle for non-custom-grouped unit
      const relatedIds = unit.group_id
        ? item.units.filter((u) => u.group_id === unit.group_id).map((u) => u.id)
        : [unit.id];

      setSelectedIds((prev) => {
        const next = new Set(prev);
        const currentlySelected = relatedIds.some((id) => prev.has(id));
        if (currentlySelected) {
          relatedIds.forEach((id) => next.delete(id));
          soundEngine.playDeselect();
        } else {
          relatedIds.forEach((id) => next.add(id));
          soundEngine.playSelect();
        }
        return next;
      });
    },
    [item.units]
  );

  const handleCommitSubmit = useCallback(() => {
    if (phaseRef.current !== 'revealed' || submitLockRef.current) return;
    submitLockRef.current = true;
    soundEngine.playSubmit();

    const currentSel = selectedIdsRef.current;
    const currentGroups = customGroupsRef.current;
    const seenNormalized = new Set<string>();
    const consumedUnitIds = new Set<string>();
    const selectedKeys: string[] = [];
    const selectedMeta: Array<{ text: string; normalized: string; unit_type: 'word' | 'phrase' }> =
      [];

    // 1. First emit custom right-dragged groups as holistic phrase entries
    for (const memberIds of Object.values(currentGroups)) {
      const activeMembers = memberIds.filter((id) => currentSel.has(id));
      if (activeMembers.length === 0) continue;
      activeMembers.forEach((id) => consumedUnitIds.add(id));

      const phraseText = buildCustomGroupPhrase(item.units, activeMembers);
      const norm = phraseText.trim().toLowerCase();
      if (!norm || seenNormalized.has(norm)) continue;
      seenNormalized.add(norm);
      selectedKeys.push(norm);
      selectedMeta.push({
        text: phraseText,
        normalized: norm,
        unit_type: activeMembers.length >= 2 || phraseText.includes(' ') ? 'phrase' : 'word',
      });
    }

    // 2. Emit remaining individually selected units / AI phrases
    for (const u of item.units) {
      if (u.isPunctuation || !currentSel.has(u.id) || consumedUnitIds.has(u.id)) continue;
      const norm = u.normalized.trim().toLowerCase();
      if (!norm || seenNormalized.has(norm)) continue;
      seenNormalized.add(norm);
      selectedKeys.push(norm);
      selectedMeta.push({
        text: u.group_id ? u.normalized : u.surface,
        normalized: norm,
        unit_type: u.unit_type,
      });
    }

    onSubmit(selectedKeys, selectedMeta);
  }, [item.units, onSubmit]);

  const handleReveal = useCallback(() => {
    if (phaseRef.current !== 'masked') return;
    soundEngine.playReveal();
    setPhase('revealed');
  }, []);

  // Global keyboard handler (strictly intercepts Tab, Space, Submit key)
  useEffect(() => {
    if (isModalOpen) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (matchesKeyBinding(e, keybindings.replay)) {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) void playAudio();
        return;
      }

      if (phaseRef.current === 'masked' && matchesKeyBinding(e, keybindings.reveal)) {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) handleReveal();
        return;
      }

      if (phaseRef.current === 'revealed' && matchesKeyBinding(e, keybindings.submit)) {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) handleCommitSubmit();
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isModalOpen, keybindings, playAudio, handleReveal, handleCommitSubmit]);

  // Optional native Electron mouse side-button handler
  useEffect(() => {
    if (isModalOpen || !keybindings.mouseSideSubmit) return;

    const unsub = window.echoAPI.onNativeMouseSideButton((dir) => {
      if (keybindings.mouseSideButton !== 'any' && keybindings.mouseSideButton !== dir) {
        return;
      }
      if (phaseRef.current === 'revealed') {
        handleCommitSubmit();
      }
    });

    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 3 || e.button === 4) e.preventDefault();
    };
    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 3 || e.button === 4) e.preventDefault();
    };

    window.addEventListener('mousedown', onMouseDown, true);
    window.addEventListener('mouseup', onMouseUp, true);

    return () => {
      unsub();
      window.removeEventListener('mousedown', onMouseDown, true);
      window.removeEventListener('mouseup', onMouseUp, true);
    };
  }, [isModalOpen, keybindings.mouseSideSubmit, keybindings.mouseSideButton, handleCommitSubmit]);

  // Finalize drag gesture on global pointerup
  useEffect(() => {
    const onPointerUp = () => {
      if (dragModeRef.current === 'right-group') {
        const pickedSet = rightDragIdsRef.current;
        const orderedIds = item.units
          .filter((u) => !u.isPunctuation && pickedSet.has(u.id))
          .map((u) => u.id);

        if (orderedIds.length >= 2) {
          const newGid = `cg_${++groupSeqRef.current}`;
          const nextGroups: Record<string, string[]> = {};
          // Remove overlapped unit IDs from any existing custom groups
          for (const [gid, ids] of Object.entries(customGroupsRef.current)) {
            const remaining = ids.filter((id) => !pickedSet.has(id));
            if (remaining.length >= 2) {
              nextGroups[gid] = remaining;
            }
          }
          nextGroups[newGid] = orderedIds;
          customGroupsRef.current = nextGroups;
          setCustomGroups(nextGroups);

          setSelectedIds((prev) => {
            const next = new Set(prev);
            orderedIds.forEach((id) => next.add(id));
            return next;
          });
        } else if (orderedIds.length === 1) {
          // Single right-click selects the unit cleanly
          setSelectedIds((prev) => {
            const next = new Set(prev);
            next.add(orderedIds[0]);
            return next;
          });
        }

        rightDragIdsRef.current.clear();
        setRightDragPreviewIds(new Set());
      }

      dragModeRef.current = 'none';
      visitedSetRef.current.clear();
    };

    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [item.units]);

  const handleUnitPointerDown = (e: React.PointerEvent, unit: SemanticUnit) => {
    if (unit.isPunctuation) return;

    // Left button: toggle single/AI-phrase, or dissolve custom group
    if (e.button === 0) {
      e.preventDefault();
      dragModeRef.current = 'left-toggle';
      visitedSetRef.current.clear();
      const key = getToggleGroupKey(unit);
      visitedSetRef.current.add(key);
      visitedSetRef.current.add(`unit:${unit.id}`);
      applyLeftInteract(unit);
      return;
    }

    // Right button: drag to group multiple units into one custom phrase
    if (e.button === 2) {
      e.preventDefault();
      dragModeRef.current = 'right-group';
      rightDragIdsRef.current = new Set([unit.id]);
      setRightDragPreviewIds(new Set([unit.id]));
      soundEngine.playSelect();
    }
  };

  const handleUnitPointerEnter = (unit: SemanticUnit) => {
    if (unit.isPunctuation) return;

    const customGid = unitToCustomGroup.get(unit.id);
    if (customGid) {
      setHoveredGroupKey(`custom:${customGid}`);
    } else if (unit.group_id) {
      setHoveredGroupKey(`ai:${unit.group_id}`);
    }

    if (dragModeRef.current === 'left-toggle') {
      const key = getToggleGroupKey(unit);
      if (visitedSetRef.current.has(key) || visitedSetRef.current.has(`unit:${unit.id}`)) return;
      visitedSetRef.current.add(key);
      visitedSetRef.current.add(`unit:${unit.id}`);
      applyLeftInteract(unit);
      return;
    }

    if (dragModeRef.current === 'right-group') {
      if (!rightDragIdsRef.current.has(unit.id)) {
        rightDragIdsRef.current.add(unit.id);
        setRightDragPreviewIds(new Set(rightDragIdsRef.current));
        soundEngine.playSelect();
      }
    }
  };

  const selectedCount = useMemo(() => {
    const consumed = new Set<string>();
    let count = 0;

    for (const ids of Object.values(customGroups)) {
      const active = ids.filter((id) => selectedIds.has(id));
      if (active.length > 0) {
        count++;
        active.forEach((id) => consumed.add(id));
      }
    }

    const norms = new Set<string>();
    for (const u of item.units) {
      if (!u.isPunctuation && selectedIds.has(u.id) && !consumed.has(u.id)) {
        norms.add(u.normalized.toLowerCase());
      }
    }
    return count + norms.size;
  }, [item.units, selectedIds, customGroups]);

  const sideBtnLabel = !keybindings.mouseSideSubmit
    ? formatKeyCode(keybindings.submit)
    : `鼠标侧键 / ${formatKeyCode(keybindings.submit)}`;

  return (
    <div className="flex-1 flex flex-col items-center justify-between px-8 pb-6 pt-2 overflow-hidden">
      {/* Subtle top context indicator */}
      <div className="w-full max-w-4xl flex items-center justify-between text-[12px] text-zinc-500 h-7">
        <div className="flex items-center gap-2">
          {item.mode === 'synthesis' ? (
            <span className="px-2.5 py-1 rounded-xl bg-emerald-500/[0.08] border border-emerald-500/20 text-emerald-300/90 text-[11px]">
              造句强化
            </span>
          ) : (
            <span className="px-2.5 py-1 rounded-xl bg-white/[0.04] border border-white/[0.06] text-zinc-400 text-[11px]">
              读句精听
            </span>
          )}
          {item.speaker && item.speaker !== 'default' && (
            <span
              className={`px-2 py-0.5 rounded-lg text-[10px] font-mono border ${
                item.speaker === 'W'
                  ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-300'
                  : 'bg-sky-500/12 border-sky-500/30 text-sky-300'
              }`}
            >
              {item.speaker}
            </span>
          )}
          {item.mode === 'synthesis' && voiceId && (
            <span className="px-2 py-0.5 rounded-lg bg-white/[0.04] border border-white/[0.06] text-[10px] font-mono text-zinc-400">
              {voiceId.replace(/^en-[A-Z]{2}-/, '').replace(/Neural$/, '')}
            </span>
          )}
          {bufferHint && <span className="text-zinc-600 text-[11px]">{bufferHint}</span>}
          {audioError && <span className="text-amber-400/80 text-[11px]">{audioError}</span>}
        </div>

        {onExitReading && (
          <button
            type="button"
            onClick={onExitReading}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-zinc-500 hover:text-zinc-300 hover:bg-white/[0.04] transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>{exitLabel || '重新导入'}</span>
          </button>
        )}
      </div>

      {/* Main Center Stage */}
      <div className="flex-1 w-full max-w-4xl flex items-center justify-center my-4">
        {phase === 'masked' ? (
          <div className="animate-mask-enter group relative w-full max-w-2xl min-h-[190px] rounded-[20px] bg-[#181B22]/90 backdrop-blur-md border border-white/[0.08] shadow-2xl shadow-black/50 flex flex-col items-center justify-center gap-5 px-8 py-10 transition-all duration-300">
            {/* Minimalist waveform visual */}
            <div className="flex items-center justify-center gap-1.5 h-10">
              {[0.4, 0.75, 1, 0.65, 0.9, 0.5, 0.85, 0.45, 0.7, 0.35].map((h, i) => (
                <span
                  key={i}
                  style={{
                    height: `${Math.round(h * 34)}px`,
                    animationDelay: `${i * 90}ms`,
                  }}
                  className={`w-[3px] rounded-full transition-colors duration-300 ${
                    isPlayingAudio
                      ? 'bg-emerald-400/85 wave-bar shadow-[0_0_10px_rgba(52,211,153,0.45)]'
                      : 'bg-zinc-600/70'
                  }`}
                />
              ))}
            </div>

            <div className="flex items-center gap-3 text-[13px] text-zinc-400">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void playAudio();
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] text-zinc-300 transition-colors cursor-pointer"
              >
                <Volume2 className="w-3.5 h-3.5 text-emerald-400/80" />
                <span>按 {formatKeyCode(keybindings.replay)} 重播</span>
              </button>
              <span className="text-zinc-600">·</span>
              <span className="text-zinc-400">
                按{' '}
                <kbd className="px-2 py-0.5 rounded-lg bg-white/[0.06] border border-white/[0.08] text-zinc-200 font-mono text-[11px]">
                  {formatKeyCode(keybindings.reveal)}
                </kbd>{' '}
                揭示原句
              </span>
            </div>
          </div>
        ) : (
          <div
            onContextMenu={(e) => e.preventDefault()}
            className="animate-reveal w-full rounded-[20px] bg-[#16181D]/90 border border-white/[0.06] px-8 py-9 shadow-2xl shadow-black/40"
          >
            {/* Semantic Units Flow */}
            <div className="flex flex-wrap items-start justify-center gap-x-2.5 gap-y-5 leading-none">
              {item.units.map((unit) => {
                if (unit.isPunctuation) {
                  return (
                    <span
                      key={unit.id}
                      className="text-[26px] font-normal text-zinc-500 self-start pt-2.5 -ml-1.5 mr-0.5 pointer-events-none"
                    >
                      {unit.surface}
                    </span>
                  );
                }

                const isSelected = selectedIds.has(unit.id);
                const isPreviewing = rightDragPreviewIds.has(unit.id);
                const isPhrase = unit.unit_type === 'phrase';
                const customGid = unitToCustomGroup.get(unit.id);
                const customGroupNum = customGid ? customGroupIndexMap.get(customGid) : undefined;
                const myHoverKey = customGid
                  ? `custom:${customGid}`
                  : unit.group_id
                  ? `ai:${unit.group_id}`
                  : null;
                const isGroupHovered = Boolean(myHoverKey && hoveredGroupKey === myHoverKey);

                return (
                  <div
                    key={unit.id}
                    onPointerDown={(e) => handleUnitPointerDown(e, unit)}
                    onPointerEnter={() => handleUnitPointerEnter(unit)}
                    onPointerLeave={() => {
                      if (myHoverKey) setHoveredGroupKey(null);
                    }}
                    className={[
                      'group relative flex flex-col items-center px-3 py-2 rounded-2xl border transition-all duration-150 cursor-pointer',
                      isPreviewing
                        ? 'bg-teal-500/20 border-teal-400/70 text-teal-200 shadow-[0_0_16px_rgba(45,212,191,0.3)]'
                        : isSelected
                        ? 'unit-selected'
                        : isPhrase
                        ? 'bg-white/[0.035] border-white/[0.09] hover:bg-white/[0.06] hover:border-white/[0.16]'
                        : 'bg-transparent border-transparent hover:bg-white/[0.04] hover:border-white/[0.08]',
                      isGroupHovered && !isSelected && !isPreviewing
                        ? 'border-emerald-400/35 bg-emerald-500/[0.06]'
                        : '',
                      isGroupHovered && customGid
                        ? 'ring-1 ring-teal-300/60'
                        : '',
                    ].join(' ')}
                  >
                    {/* Subtle custom-group badge */}
                    {customGroupNum !== undefined && !isPreviewing && (
                      <span
                        title="右键自定义词组（左键点击或划过可取消并拆开）"
                        className="absolute -top-2 -right-1.5 px-1.5 py-0.5 rounded-full bg-teal-500/25 border border-teal-400/50 text-[9px] font-mono text-teal-200 leading-none"
                      >
                        组{customGroupNum}
                      </span>
                    )}

                    {/* Surface Word / Phrase */}
                    <span className="unit-word text-[24px] font-medium tracking-tight text-zinc-100 leading-snug">
                      {unit.surface}
                    </span>

                    {/* Group link underline (AI discontinuous phrase OR user right-drag custom group) */}
                    {(unit.group_id || customGid || isPreviewing) && (
                      <span
                        className={`w-full h-[2px] rounded-full mt-0.5 transition-colors ${
                          isPreviewing
                            ? 'bg-teal-300'
                            : customGid
                            ? 'bg-teal-400/90 shadow-[0_0_8px_rgba(45,212,191,0.6)]'
                            : isSelected
                            ? 'bg-emerald-400/80'
                            : isGroupHovered
                            ? 'bg-emerald-400/50'
                            : 'bg-zinc-600/60'
                        }`}
                      />
                    )}

                    {/* Compact POS + Contextual Chinese Meaning */}
                    <div className="unit-meta mt-1.5 flex items-center gap-1 text-[11px] leading-tight text-zinc-400 max-w-[180px] text-center">
                      {unit.pos && (
                        <span
                          className={`font-mono text-[10px] ${
                            isSelected || isPreviewing
                              ? 'text-emerald-300/90'
                              : isPhrase
                              ? 'text-emerald-400/70'
                              : 'text-zinc-500'
                          }`}
                        >
                          {unit.pos}
                        </span>
                      )}
                      {unit.meaning && <span className="truncate">{unit.meaning}</span>}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Revealed Action Footer */}
            <div className="mt-8 pt-4 border-t border-white/[0.05] flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => void playAudio()}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.06] text-[12px] text-zinc-300 transition-colors cursor-pointer"
                >
                  <Volume2
                    className={`w-3.5 h-3.5 ${
                      isPlayingAudio ? 'text-emerald-400 animate-pulse' : 'text-zinc-400'
                    }`}
                  />
                  <span>重播 ({formatKeyCode(keybindings.replay)})</span>
                </button>

                <span className="text-[12px] text-zinc-500">
                  {selectedCount > 0 ? (
                    <span className="text-emerald-400/90">
                      已标记 {selectedCount} 项未听清/生词
                    </span>
                  ) : (
                    '左键点/划选词 · 右键拖动合并成词组'
                  )}
                </span>
              </div>

              <button
                type="button"
                onClick={handleCommitSubmit}
                className="flex items-center gap-2 px-4 py-2 rounded-2xl bg-white/[0.06] hover:bg-emerald-500/20 border border-white/[0.09] hover:border-emerald-400/40 text-[12px] text-zinc-200 hover:text-emerald-200 transition-all cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>完成并下一题</span>
                <kbd className="ml-1 px-1.5 py-0.5 rounded-lg bg-black/30 text-[10px] font-mono text-zinc-400">
                  {sideBtnLabel}
                </kbd>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Bottom Restrained Flow Hint Bar */}
      <footer className="w-full max-w-4xl flex items-center justify-center gap-4 text-[11px] text-zinc-500/90">
        <span>
          <kbd className="font-mono text-zinc-400">{formatKeyCode(keybindings.replay)}</kbd> 重播
        </span>
        <span className="text-zinc-700">·</span>
        <span>左键点/划反选</span>
        <span className="text-zinc-700">·</span>
        <span>右键拖合成词组（左键点/划拆开）</span>
        <span className="text-zinc-700">·</span>
        <span>
          <kbd className="font-mono text-zinc-400">{sideBtnLabel}</kbd> 揭示 / 下一题
        </span>
      </footer>
    </div>
  );
};
