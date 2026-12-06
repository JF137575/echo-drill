import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Volume2, Pause, Play, Check, RotateCcw, Search, SkipBack } from 'lucide-react';
import { DrillItem, KeyBindings, SemanticUnit, TTSSettings } from '../types';
import { dictionaryWord, meaningWithoutPartOfSpeech } from '../utils/dictionaryMeaning';
import { formatKeyCode, formatPlaybackShortcut, matchesKeyBinding, matchesPlaybackShortcut } from '../utils/keymatch';
import { soundEngine } from '../utils/sound';
import { getVoiceForSpeaker, isVoiceEnabled } from '../utils/tts';
import type { ReadingGloss } from './DictionaryLookup';

interface PracticeStageProps {
  item: DrillItem;
  ttsSettings: TTSSettings;
  keybindings: KeyBindings;
  isActive: boolean;
  isModalOpen: boolean;
  offlineTranslation?: boolean;
  supplementWordMeanings?: boolean;
  wordLookupAvailable?: boolean;
  onWordLookup?: (word: string, sentence: string, gloss?: ReadingGloss) => void;
  onSubmit: (
    selectedKeys: string[],
    selectedMeta: Array<{ text: string; normalized: string; unit_type: 'word' | 'phrase' }>
  ) => void;
  onPrevSentence?: () => void;
  canGoPrev?: boolean;
  onExitReading?: () => void;
  exitLabel?: string;
  bufferHint?: string;
}

/** Canonical selection key: discontinuous phrases share group_id; normal units use unit.id */
function getToggleGroupKey(unit: SemanticUnit): string {
  return unit.group_id ? `grp:${unit.group_id}` : `unit:${unit.id}`;
}

/**
 * Expand multi-word AI phrase units (surface containing spaces) into individual
 * word tiles linked by a shared `group_id`, so left-click selects/deselects
 * the whole phrase while right-drag / right-click can pluck out individual words.
 */
function expandPhraseUnits(units: SemanticUnit[]) {
  const tiles: SemanticUnit[] = [];
  const phraseGlosses = new Map<string, ReadingGloss & { anchorId: string }>();
  for (const unit of units) {
    if (unit.isPunctuation) {
      tiles.push(unit);
      continue;
    }
    const words = unit.surface.trim().split(/\s+/);
    const groupId = unit.group_id || (words.length > 1 ? `ai_${unit.id}` : undefined);
    if (!groupId) {
      tiles.push(unit);
      continue;
    }
    if (unit.meaning && !phraseGlosses.has(groupId)) {
      phraseGlosses.set(groupId, {
        anchorId: words.length > 1 ? `${unit.id}_w0` : unit.id,
        phrase: unit.normalized,
        pos: unit.pos,
        meaning: unit.meaning,
      });
    }
    words.forEach((word, index) => {
      tiles.push({
        id: words.length > 1 ? `${unit.id}_w${index}` : unit.id,
        surface: word,
        normalized: unit.normalized,
        pos: '',
        meaning: unit.wordMeanings?.[index] ?? '',
        unit_type: words.length > 1 ? 'phrase' : unit.unit_type,
        group_id: groupId,
      });
    });
  }
  return { tiles, phraseGlosses };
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
  isActive,
  isModalOpen,
  offlineTranslation,
  supplementWordMeanings,
  wordLookupAvailable,
  onWordLookup,
  onSubmit,
  onPrevSentence,
  canGoPrev,
  onExitReading,
  exitLabel,
  bufferHint,
}) => {
  const [phase, setPhase] = useState<'masked' | 'revealed'>('masked');
  const { tiles, phraseGlosses } = useMemo(() => expandPhraseUnits(item.units), [item.units]);
  const [unitsState, setUnitsState] = useState<SemanticUnit[]>(tiles);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [customGroups, setCustomGroups] = useState<Record<string, string[]>>({});
  const [rightDragPreviewIds, setRightDragPreviewIds] = useState<Set<string>>(new Set());
  const [hoveredGroupKey, setHoveredGroupKey] = useState<string | null>(null);
  const [translation, setTranslation] = useState('');
  const [translationLoading, setTranslationLoading] = useState(false);
  const [translationError, setTranslationError] = useState('');
  const translationRequest = useRef(0);
  const [supplementalGlosses, setSupplementalGlosses] = useState<Record<string, string>>({});

  useEffect(() => {
    setSupplementalGlosses({});
    if (!isActive || !supplementWordMeanings) return;
    const words = [...new Set(tiles
      .filter((unit) => !unit.meaning && dictionaryWord.test(unit.surface))
      .map((unit) => unit.surface.toLowerCase()))];
    let active = true;
    const fill = async () => {
      for (let i = 0; active && i < words.length; i += 4) {
        await Promise.all(words.slice(i, i + 4).map(async (word) => {
          const entry = await window.echoAPI.dictionary.lookup(word).catch(() => undefined);
          if (active && entry?.status === 'found' && entry.meanings[0]) {
            setSupplementalGlosses((current) => ({ ...current, [word]: entry.meanings[0] }));
          }
        }));
      }
    };
    void fill();
    return () => { active = false; };
  }, [item.id, tiles, isActive, supplementWordMeanings]);

  useEffect(() => {
    setTranslation('');
    setTranslationError('');
    setTranslationLoading(false);
    return () => { translationRequest.current++; };
  }, [item.id, offlineTranslation]);

  const translateSentence = async () => {
    if (translation) {
      setTranslation('');
      return;
    }
    const request = ++translationRequest.current;
    setTranslationLoading(true);
    setTranslationError('');
    try {
      const text = await window.echoAPI.offline.translate(item.text);
      if (request === translationRequest.current) setTranslation(text);
    } catch (error) {
      if (request === translationRequest.current) {
        setTranslationError(error instanceof Error
          ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '')
          : '离线翻译失败，请重试。');
      }
    } finally {
      if (request === translationRequest.current) setTranslationLoading(false);
    }
  };

  // Refs for synchronous access during pointer drags and keyboard shortcuts
  const unitsStateRef = useRef<SemanticUnit[]>(unitsState);
  unitsStateRef.current = unitsState;
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const itemVoice = item.voiceId ? { provider: item.ttsProvider ?? 'edge_neural', id: item.voiceId } as const : undefined;
  const selectedVoice = item.mode === 'synthesis' && itemVoice && isVoiceEnabled(ttsSettings, itemVoice)
    ? itemVoice
    : getVoiceForSpeaker(ttsSettings, item.speaker);
  const voiceId = selectedVoice?.id;
  const voiceProvider = selectedVoice?.provider;
  const matchingTTS = itemVoice && itemVoice.provider === voiceProvider && itemVoice.id === voiceId;
  const prefetchedAudio = matchingTTS ? item.audioBase64 : undefined;
  const audioSrcCacheRef = useRef(prefetchedAudio);
  const audioRequestRef = useRef(0);
  const lastAutoPlayedItemIdRef = useRef<string | null>(null);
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
    unitsStateRef.current = tiles;
    setUnitsState(tiles);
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
      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [item.id, prefetchedAudio, voiceProvider, voiceId]);

  // Auto-pause audio when switching away to another tab
  useEffect(() => {
    if (!isActive) {
      if (audioRef.current && !audioRef.current.paused) {
        audioRef.current.pause();
      }
      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      setIsPlayingAudio(false);
    }
  }, [isActive]);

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

  /** Always restart playback from 0:00 */
  const replayAudio = useCallback(async () => {
    if (!voiceProvider || !voiceId) {
      setAudioError('请先在设置中启用音色');
      return;
    }
    const requestId = ++audioRequestRef.current;
    try {
      setAudioError(null);
      let src = audioSrcCacheRef.current;
      if (!src) {
        src = await window.echoAPI.tts.synthesize(item.text, { provider: voiceProvider, id: voiceId });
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
  }, [item.text, voiceId, voiceProvider, speakFallback]);

  /** Toggle pause / resume; if ended or not yet loaded, plays from start */
  const togglePlayPause = useCallback(async () => {
    const audio = audioRef.current;
    if (audio && !audio.paused && !audio.ended) {
      audio.pause();
      setIsPlayingAudio(false);
      return;
    }
    if (audio && audio.paused && !audio.ended && audio.currentTime > 0) {
      setIsPlayingAudio(true);
      try {
        await audio.play();
      } catch {
        setIsPlayingAudio(false);
      }
      return;
    }
    await replayAudio();
  }, [replayAudio]);

  // Auto-play ONLY once when entering a brand-new item while active (NEVER replays on tab switch back!)
  useEffect(() => {
    if (!isActive) return;
    if (lastAutoPlayedItemIdRef.current === item.id) return;
    lastAutoPlayedItemIdRef.current = item.id;

    const timer = setTimeout(() => {
      void replayAudio();
    }, 120);
    return () => clearTimeout(timer);
  }, [item.id, isActive, replayAudio]);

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
          const mUnit = unitsStateRef.current.find((u) => u.id === mid);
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
        ? unitsStateRef.current.filter((u) => u.group_id === unit.group_id).map((u) => u.id)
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

      const phraseText = buildCustomGroupPhrase(unitsStateRef.current, activeMembers);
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
    const currentUnits = unitsStateRef.current;
    for (const u of currentUnits) {
      if (u.isPunctuation || !currentSel.has(u.id) || consumedUnitIds.has(u.id)) continue;

      if (u.group_id) {
        const groupMembers = currentUnits.filter((m) => !m.isPunctuation && m.group_id === u.group_id);
        const activeMembers = groupMembers.filter((m) => currentSel.has(m.id) && !consumedUnitIds.has(m.id));
        if (activeMembers.length === 0) continue;

        activeMembers.forEach((m) => consumedUnitIds.add(m.id));
        const activeIds = activeMembers.map((m) => m.id);
        const isWholeAiGroup = activeMembers.length === groupMembers.length;
        const text = isWholeAiGroup
          ? u.normalized || buildCustomGroupPhrase(currentUnits, activeIds)
          : buildCustomGroupPhrase(currentUnits, activeIds);
        const norm = text.trim().toLowerCase();
        if (!norm || seenNormalized.has(norm)) continue;
        seenNormalized.add(norm);
        selectedKeys.push(norm);
        selectedMeta.push({
          text,
          normalized: norm,
          unit_type: activeMembers.length > 1 || isWholeAiGroup ? 'phrase' : 'word',
        });
        continue;
      }

      const norm = u.normalized.trim().toLowerCase();
      if (!norm || seenNormalized.has(norm)) continue;
      seenNormalized.add(norm);
      selectedKeys.push(norm);
      selectedMeta.push({
        text: u.surface,
        normalized: norm,
        unit_type: u.unit_type,
      });
    }

    onSubmit(selectedKeys, selectedMeta);
  }, [onSubmit]);

  const handleReveal = useCallback(() => {
    if (phaseRef.current !== 'masked') return;
    soundEngine.playReveal();
    setPhase('revealed');
  }, []);

  // Unified keyboard handler for playback, replay, and answer controls
  useEffect(() => {
    if (!isActive || isModalOpen) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if ((e.key === 'Enter' || e.key === ' ') && target?.closest?.('[data-reading-tool]')) return;

      // Check combo-capable replay FIRST (e.g. Ctrl+R before plain R), and dedicated playFromStart (default Tab)
      if (
        matchesKeyBinding(e, keybindings.replay) ||
        matchesKeyBinding(e, keybindings.playFromStart)
      ) {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) void replayAudio();
        return;
      }

      if (matchesKeyBinding(e, keybindings.rewind)) {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) {
          if (onPrevSentence && canGoPrev) {
            onPrevSentence();
          } else {
            void replayAudio();
          }
        }
        return;
      }

      if (matchesPlaybackShortcut(e, keybindings.playPause)) {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) void togglePlayPause();
        return;
      }

      if (matchesKeyBinding(e, keybindings.confirmNext)) {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) {
          if (phaseRef.current === 'masked') {
            handleReveal();
          } else {
            handleCommitSubmit();
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    isActive,
    isModalOpen,
    keybindings,
    replayAudio,
    togglePlayPause,
    handleReveal,
    handleCommitSubmit,
    onPrevSentence,
    canGoPrev,
  ]);

  // Finalize drag gesture on global pointerup
  useEffect(() => {
    const onPointerUp = () => {
      if (dragModeRef.current === 'right-group') {
        const pickedSet = rightDragIdsRef.current;
        const currentUnits = unitsStateRef.current;
        const orderedIds = currentUnits
          .filter((u) => !u.isPunctuation && pickedSet.has(u.id))
          .map((u) => u.id);

        if (orderedIds.length >= 1) {
          // Detach picked units from any AI phrase group; clean up orphaned 1-word AI groups
          const detached = currentUnits.map((u) =>
            pickedSet.has(u.id) && u.group_id
              ? { ...u, group_id: undefined, unit_type: 'word' as const, normalized: u.surface.toLowerCase() }
              : u
          );
          const groupCounts = new Map<string, number>();
          for (const u of detached) {
            if (u.group_id) groupCounts.set(u.group_id, (groupCounts.get(u.group_id) ?? 0) + 1);
          }
          const nextUnits = detached.map((u) =>
            u.group_id && (groupCounts.get(u.group_id) ?? 0) < 2
              ? { ...u, group_id: undefined, unit_type: 'word' as const, normalized: u.surface.toLowerCase() }
              : u
          );
          unitsStateRef.current = nextUnits;
          setUnitsState(nextUnits);
        }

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
          // Remove from any existing custom group if single right-clicked, then select cleanly
          const nextGroups: Record<string, string[]> = {};
          let changedGroups = false;
          for (const [gid, ids] of Object.entries(customGroupsRef.current)) {
            if (ids.includes(orderedIds[0])) {
              changedGroups = true;
              const remaining = ids.filter((id) => id !== orderedIds[0]);
              if (remaining.length >= 2) {
                nextGroups[gid] = remaining;
              }
            } else {
              nextGroups[gid] = ids;
            }
          }
          if (changedGroups) {
            customGroupsRef.current = nextGroups;
            setCustomGroups(nextGroups);
          }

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
    for (const u of unitsState) {
      if (!u.isPunctuation && selectedIds.has(u.id) && !consumed.has(u.id)) {
        norms.add(u.normalized.toLowerCase());
      }
    }
    return count + norms.size;
  }, [unitsState, selectedIds, customGroups]);

  return (
    <div className="flex-1 min-h-0 flex flex-col items-center justify-between px-8 pb-5 pt-4 overflow-hidden">
      {/* Subtle top context indicator */}
      <div className="w-full max-w-4xl flex items-center justify-between text-[12px] text-zinc-500 h-7 shrink-0">
        <div className="flex items-center gap-2">
          {item.mode === 'synthesis' ? (
            <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 text-[11px] font-medium">
              造句强化
            </span>
          ) : (
            <span className="px-2 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.07] text-zinc-400 text-[11px]">
              读句精听
            </span>
          )}
          {item.speaker && item.speaker !== 'default' && (
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] font-mono border ${
                item.speaker === 'W'
                  ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300'
                  : 'bg-sky-500/10 border-sky-500/25 text-sky-300'
              }`}
            >
              {item.speaker}
            </span>
          )}
          {item.mode === 'synthesis' && voiceId && (
            <span className="px-1.5 py-0.5 rounded bg-white/[0.04] border border-white/[0.06] text-[10px] font-mono text-zinc-400">
              {voiceId.replace(/^en-[A-Z]{2}-/, '').replace(/Neural$/, '')}
            </span>
          )}
          {bufferHint && <span className="text-zinc-500 text-[11px] tabular-nums">{bufferHint}</span>}
          {audioError && <span className="text-amber-400/85 text-[11px]">{audioError}</span>}
        </div>

        <div className="flex items-center gap-1.5">
          {canGoPrev && onPrevSentence && (
            <button
              type="button"
              onClick={onPrevSentence}
              className="flex items-center gap-1 px-2.5 py-1 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.05] transition-colors cursor-pointer"
            >
              <SkipBack className="w-3 h-3" />
              <span>上一句 ({formatKeyCode(keybindings.rewind)})</span>
            </button>
          )}
          {onExitReading && (
            <button
              type="button"
              onClick={onExitReading}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.05] transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>{exitLabel || '重新导入'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Center Stage (min-h-0 allows long monologues to scroll cleanly!) */}
      <div className="flex-1 min-h-0 w-full max-w-4xl flex items-center justify-center my-4 overflow-hidden">
        {phase === 'masked' ? (
          <div className="animate-mask-enter w-full max-w-xl min-h-[176px] rounded-xl bg-[#14161B] border border-white/[0.08] flex flex-col items-center justify-center gap-5 px-8 py-9">
            {/* Understated audio activity indicator */}
            <div className="flex items-center justify-center gap-[5px] h-9">
              {[
                { h: 0.38, d: 0.92 },
                { h: 0.72, d: 1.14 },
                { h: 0.95, d: 0.86 },
                { h: 0.62, d: 1.08 },
                { h: 0.88, d: 0.96 },
                { h: 0.48, d: 1.18 },
                { h: 0.82, d: 0.9 },
                { h: 0.56, d: 1.04 },
                { h: 0.34, d: 1.12 },
              ].map((bar, i) => (
                <span
                  key={i}
                  style={
                    {
                      height: `${Math.round(bar.h * 30)}px`,
                      animationDelay: `${i * 75}ms`,
                      '--wave-dur': `${bar.d}s`,
                    } as React.CSSProperties
                  }
                  className={`w-[2.5px] rounded-full transition-colors duration-200 ${
                    isPlayingAudio ? 'bg-emerald-400/90 wave-bar' : 'bg-zinc-700'
                  }`}
                />
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2.5 text-[12.5px] text-zinc-400">
              <button
                type="button"
                onClick={() => void togglePlayPause()}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.07] text-zinc-200 transition-colors cursor-pointer"
              >
                {isPlayingAudio ? (
                  <Pause className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Play className="w-3.5 h-3.5 text-emerald-400" />
                )}
                <span>
                  {isPlayingAudio ? '暂停' : '播放'} ({formatPlaybackShortcut(keybindings.playPause)})
                </span>
              </button>
              <button
                type="button"
                onClick={() => void replayAudio()}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.07] text-zinc-300 transition-colors cursor-pointer"
              >
                <Volume2 className="w-3.5 h-3.5 text-zinc-400" />
                <span>重播 ({formatKeyCode(keybindings.playFromStart)})</span>
              </button>
              <span className="text-zinc-700">·</span>
              <span className="text-zinc-400">
                按{' '}
                <kbd className="px-1.5 py-0.5 rounded bg-white/[0.05] border border-white/[0.1] text-zinc-200 font-mono text-[11px]">
                  {formatKeyCode(keybindings.confirmNext)}
                </kbd>{' '}
                揭示原句
              </span>
            </div>
          </div>
        ) : (
          <div
            onContextMenu={(e) => e.preventDefault()}
            className="animate-reveal w-full max-h-full flex flex-col px-2 py-2 overflow-hidden"
          >
            {/* Scrollable Semantic Units Flow — keeps LikrFG's open-canvas aesthetic while scrolling long text cleanly */}
            <div className="flex-1 min-h-0 overflow-y-auto pr-2 py-3">
              <div className="flex flex-wrap items-start justify-center gap-x-1.5 gap-y-4 leading-none">
              {unitsState.map((unit) => {
                if (unit.isPunctuation) {
                  return (
                    <span
                      key={unit.id}
                      className="text-[26px] font-normal text-zinc-500 self-start pt-1.5 -ml-1 mr-0.5 pointer-events-none"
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
                const phraseGloss = unit.group_id ? phraseGlosses.get(unit.group_id) : undefined;
                const gloss = phraseGloss ?? ((unit.meaning || unit.pos) ? { pos: unit.pos, meaning: unit.meaning } : undefined);
                const supplemental = supplementalGlosses[unit.surface.toLowerCase()];
                const visibleMeaning = meaningWithoutPartOfSpeech(unit.meaning || supplemental || '');
                const visiblePhraseMeaning = phraseGloss?.anchorId === unit.id
                  ? meaningWithoutPartOfSpeech(phraseGloss.meaning ?? '')
                  : '';
                const canOpenGloss = onWordLookup && dictionaryWord.test(unit.surface) && (wordLookupAvailable || gloss);

                return (
                  <div
                    key={unit.id}
                    onPointerDown={(e) => handleUnitPointerDown(e, unit)}
                    onPointerEnter={() => handleUnitPointerEnter(unit)}
                    onPointerLeave={() => {
                      if (myHoverKey) setHoveredGroupKey(null);
                    }}
                    className={[
                      'group relative flex flex-col items-center px-2.5 py-1.5 rounded-lg border transition-colors duration-100 cursor-pointer',
                      isPreviewing
                        ? 'bg-teal-500/15 border-teal-400/60 text-teal-200'
                        : isSelected
                        ? 'unit-selected'
                        : isPhrase
                        ? 'bg-white/[0.025] border-white/[0.08] hover:bg-white/[0.055] hover:border-white/[0.15]'
                        : 'bg-transparent border-transparent hover:bg-white/[0.04] hover:border-white/[0.08]',
                      isGroupHovered && !isSelected && !isPreviewing
                        ? 'border-emerald-400/35 bg-emerald-500/[0.06]'
                        : '',
                      isGroupHovered && customGid
                        ? 'ring-1 ring-teal-400/50'
                        : '',
                    ].join(' ')}
                  >
                    {/* Subtle custom-group badge */}
                    {customGroupNum !== undefined && !isPreviewing && (
                      <span
                        title="右键自定义词组（左键点击或划过可取消并拆开）"
                        className="absolute -top-2 -right-1 px-1 py-0.5 rounded bg-[#14161B] border border-teal-400/50 text-[9px] font-mono text-teal-300 leading-none"
                      >
                        组{customGroupNum}
                      </span>
                    )}

                    {/* Surface Word / Phrase */}
                    <span className="unit-word text-[26px] font-medium tracking-[-0.015em] text-[#F1F3F5] leading-snug">
                      {unit.surface}
                    </span>

                    {/* Group link underline (AI discontinuous phrase OR user right-drag custom group) */}
                    {(unit.group_id || customGid || isPreviewing) && (
                      <span
                        className={`w-full h-[2px] rounded-full mt-0.5 transition-colors ${
                          isPreviewing
                            ? 'bg-teal-300'
                            : customGid
                            ? 'bg-teal-400/90'
                            : isSelected
                            ? 'bg-emerald-400/80'
                            : isGroupHovered
                            ? 'bg-emerald-400/50'
                            : 'bg-zinc-600/70'
                        }`}
                      />
                    )}

                    <div className="unit-meta mt-1 flex min-h-3 items-center text-[11px] leading-tight text-zinc-400 max-w-[180px] text-center">
                      {canOpenGloss ? (
                        <button
                          type="button"
                          data-reading-tool
                          aria-label={`查看 ${unit.surface} 的词义`}
                          title={visibleMeaning || '查看词义'}
                          onPointerDown={(event) => { if (event.button === 0) event.stopPropagation(); }}
                          onClick={() => {
                            audioRef.current?.pause();
                            window.speechSynthesis?.cancel();
                            setIsPlayingAudio(false);
                            onWordLookup(unit.surface, item.text, gloss);
                          }}
                          className="cursor-pointer truncate rounded-sm hover:text-emerald-300 hover:underline focus-visible:outline focus-visible:outline-1 focus-visible:outline-emerald-400"
                        >
                          {visibleMeaning || <Search aria-hidden="true" className="size-3" />}
                        </button>
                      ) : visibleMeaning && <span className="truncate" title={visibleMeaning}>{visibleMeaning}</span>}
                    </div>
                    {visiblePhraseMeaning && (
                      <span
                        className="mt-0.5 max-w-[180px] truncate text-center text-[11px] leading-tight text-emerald-400/80"
                        title={phraseGloss?.phrase}
                      >
                        {visiblePhraseMeaning}
                      </span>
                    )}
                  </div>
                );
              })}
              </div>
            </div>

            {offlineTranslation && (
              <div className="mt-2 space-y-2 px-2">
                <button
                  type="button"
                  data-reading-tool
                  onClick={() => void translateSentence()}
                  disabled={translationLoading}
                  className="cursor-pointer rounded-md border border-white/[0.08] px-2.5 py-1.5 text-xs text-zinc-300 hover:bg-white/[0.06] disabled:cursor-wait"
                >
                  {translationLoading ? '正在离线翻译…' : translation ? '隐藏译文' : '翻译本句'}
                </button>
                {translation && <p aria-live="polite" className="max-h-24 overflow-y-auto text-sm leading-relaxed text-zinc-200">{translation}</p>}
                {translationError && <p role="alert" className="text-xs text-amber-300">{translationError}</p>}
              </div>
            )}

            {/* Pinned Revealed Action Footer */}
            <div className="mt-5 pt-4 border-t border-white/[0.07] flex items-center justify-between gap-4 shrink-0">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void togglePlayPause()}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#14161B] hover:bg-[#1B1E25] border border-white/[0.08] text-[12px] text-zinc-300 transition-colors cursor-pointer"
                >
                  {isPlayingAudio ? (
                    <Pause className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Play className="w-3.5 h-3.5 text-zinc-400" />
                  )}
                  <span>
                    {isPlayingAudio ? '暂停' : '播放'} ({formatPlaybackShortcut(keybindings.playPause)})
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => void replayAudio()}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#14161B] hover:bg-[#1B1E25] border border-white/[0.08] text-[12px] text-zinc-300 transition-colors cursor-pointer"
                >
                  <Volume2 className="w-3.5 h-3.5 text-zinc-400" />
                  <span>重播 ({formatKeyCode(keybindings.playFromStart)})</span>
                </button>

                <span className="text-[12px] text-zinc-500 ml-0.5">
                  {selectedCount > 0 ? (
                    <span className="text-emerald-400 tabular-nums">
                      已标记 {selectedCount} 项
                    </span>
                  ) : (
                    '左键点/划选词 · 右键拖合并词组'
                  )}
                </span>
              </div>

              <button
                type="button"
                onClick={handleCommitSubmit}
                className="flex items-center gap-2 px-4 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#07130E] font-medium text-[12.5px] transition-colors cursor-pointer shrink-0"
              >
                <Check className="w-3.5 h-3.5 stroke-[2.25]" />
                <span>下一题</span>
                <kbd className="ml-0.5 px-1.5 py-0.5 rounded bg-black/15 text-[10px] font-mono text-[#07130E]/80">
                  {formatKeyCode(keybindings.confirmNext)}
                </kbd>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Bottom Restrained Flow Hint Bar */}
      <footer className="w-full max-w-4xl flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] text-zinc-500 shrink-0">
        <span>
          <kbd className="font-mono text-zinc-400">{formatPlaybackShortcut(keybindings.playPause)}</kbd> 播放/暂停
        </span>
        <span className="text-zinc-700">·</span>
        <span>
          <kbd className="font-mono text-zinc-400">{formatKeyCode(keybindings.confirmNext)}</kbd> 揭示/下一题
        </span>
        <span className="text-zinc-700">·</span>
        <span>
          <kbd className="font-mono text-zinc-400">{formatKeyCode(keybindings.rewind)}</kbd> 上一句
        </span>
        <span className="text-zinc-700">·</span>
        <span>
          <kbd className="font-mono text-zinc-400">{formatKeyCode(keybindings.playFromStart)}</kbd> 从头重播
        </span>
        <span className="text-zinc-700">·</span>
        <span>右键拖合词组</span>
      </footer>
    </div>
  );
};
