import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Square, Volume2, X } from 'lucide-react';
import type { ContextSource, DictionaryAccent, DictionaryLookupResult } from '../types';

export type DictionaryLookupHandler = (word: string) => void;
export interface ReadingGloss {
  pos?: string;
  meaning?: string;
  phrase?: string;
}

export function DictionaryWords({ text, onLookup }: { text: string; onLookup?: DictionaryLookupHandler }) {
  if (!onLookup) return text;

  return text.split(/([a-z]+(?:['’-][a-z]+)*)/gi).map((part, index) => (
    <Fragment key={index}>
      {index % 2 === 1 && part.length <= 40 ? (
        <button
          type="button"
          aria-label={`查询 ${part}`}
          onClick={() => onLookup(part)}
          className="cursor-pointer rounded-sm hover:text-emerald-300 hover:underline hover:decoration-emerald-400/60 hover:underline-offset-4 focus-visible:outline focus-visible:outline-1 focus-visible:outline-emerald-400"
        >
          {part}
        </button>
      ) : part}
    </Fragment>
  ));
}

const lookupMessages = {
  not_found: '未找到释义。',
  unavailable: '有道词典暂时不可用，请稍后再试。',
  invalid: '请输入一个英文单词。',
  disabled: '请先在「实验性功能」中开启查词。',
};

const accents = [
  { value: 'uk', label: '英式' },
  { value: 'us', label: '美式' },
] as const;

export function DictionaryLookup({ word, sentence, gloss, onlineEnabled, offlineEnabled, dictionaryFallback, cloudEnabled, onClose }: {
  word: string;
  sentence?: string;
  gloss?: ReadingGloss;
  onlineEnabled: boolean;
  offlineEnabled: boolean;
  dictionaryFallback: boolean;
  cloudEnabled: boolean;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [result, setResult] = useState<DictionaryLookupResult | null>(null);
  const [useOnline, setUseOnline] = useState(false);
  const [contextMeaning, setContextMeaning] = useState('');
  const [contextError, setContextError] = useState('');
  const [contextLoading, setContextLoading] = useState(false);
  const hasDictionary = offlineEnabled || onlineEnabled;
  const [pronunciation, setPronunciation] = useState<{ accent: DictionaryAccent; loading: boolean } | null>(null);
  const [pronunciationError, setPronunciationError] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const requestRef = useRef(0);

  const stopPronunciation = useCallback(() => {
    requestRef.current++;
    const audio = audioRef.current;
    if (!audio) return;
    audio.onended = null;
    audio.onerror = null;
    audio.pause();
    audioRef.current = null;
  }, []);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => {
      stopPronunciation();
      element?.close();
    };
  }, [stopPronunciation]);

  useEffect(() => {
    if (!hasDictionary) return;
    let active = true;
    void window.echoAPI.dictionary.lookup(word, useOnline).then(
      (entry) => { if (active) setResult(entry); },
      () => { if (active) setResult({ status: 'unavailable' }); }
    );
    return () => { active = false; };
  }, [word, hasDictionary, useOnline, offlineEnabled, dictionaryFallback]);

  const explain = async (source: ContextSource) => {
    if (!sentence) return;
    setContextLoading(true);
    setContextMeaning('');
    setContextError('');
    try {
      setContextMeaning(await window.echoAPI.offline.explainWord(word, sentence, source));
    } catch {
      setContextError(source === 'ollama'
        ? '本地解释暂不可用，请确认本机 Ollama 与所选模型可用。'
        : '云端解释暂不可用，请检查模型设置。');
    } finally {
      setContextLoading(false);
    }
  };

  const playPronunciation = async (accent: DictionaryAccent) => {
    stopPronunciation();
    setPronunciationError(false);
    if (pronunciation?.accent === accent) {
      setPronunciation(null);
      return;
    }

    const request = requestRef.current;
    setPronunciation({ accent, loading: true });
    const finish = (failed: boolean) => {
      if (request !== requestRef.current) return;
      stopPronunciation();
      setPronunciation(null);
      setPronunciationError(failed);
    };

    try {
      const source = await window.echoAPI.dictionary.pronounce(word, accent);
      if (request !== requestRef.current) return;
      if (!source) {
        finish(true);
        return;
      }
      const audio = new Audio(source);
      audioRef.current = audio;
      audio.onended = () => finish(false);
      audio.onerror = () => finish(true);
      await audio.play();
      if (request === requestRef.current) setPronunciation({ accent, loading: false });
    } catch {
      finish(true);
    }
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby="dictionary-word"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className="m-auto max-h-[85vh] w-[min(420px,calc(100vw-2rem))] overflow-y-auto rounded-xl border border-white/[0.09] bg-[#14161B] text-zinc-200 shadow-2xl backdrop:bg-black/60"
    >
      <div className="space-y-4 p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="dictionary-word" className="break-words text-xl font-semibold text-zinc-100">{word}</h2>
            {result?.status === 'found' && (result.uk || result.us) && (
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-400">
                {result.uk && <span>{result.source === 'offline' ? '音标' : '英'} /{result.uk}/</span>}
                {result.us && <span>美 /{result.us}/</span>}
                {result.source === 'offline' && result.word !== word.toLowerCase() && <span>原形 {result.word}</span>}
              </div>
            )}
          </div>
          <button
            type="button"
            aria-label="关闭词典"
            onClick={onClose}
            className="cursor-pointer rounded-md p-1.5 text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100 focus-visible:outline focus-visible:outline-1 focus-visible:outline-emerald-400"
          >
            <X className="size-4" />
          </button>
        </div>
        {onlineEnabled && <div className="flex flex-wrap items-center gap-2">
          {accents.map(({ value, label }) => {
            const active = pronunciation?.accent === value;
            const Icon = active ? (pronunciation.loading ? Loader2 : Square) : Volume2;
            return (
              <button
                key={value}
                type="button"
                aria-label={`${active ? '停止' : '播放'}${label}发音`}
                aria-pressed={active}
                onClick={() => void playPronunciation(value)}
                className={`flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs transition-colors focus-visible:outline focus-visible:outline-1 focus-visible:outline-emerald-400 ${active ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300' : 'border-white/[0.08] text-zinc-300 hover:bg-white/[0.06]'}`}
              >
                <Icon aria-hidden="true" className={`size-3.5 ${active && pronunciation.loading ? 'animate-spin' : ''}`} />
                {label}
              </button>
            );
          })}
          {offlineEnabled && (
            <button
              type="button"
              onClick={() => {
                setResult(null);
                setUseOnline((current) => !current);
              }}
              className="cursor-pointer rounded-md border border-white/[0.08] px-2.5 py-1.5 text-xs text-zinc-300 hover:bg-white/[0.06]"
            >
              {useOnline ? '查看离线词义' : '查看在线词义'}
            </button>
          )}
          {pronunciationError && <p role="status" className="text-xs text-amber-300">发音暂时不可用，请重试。</p>}
        </div>}
        {hasDictionary && <div aria-live="polite" className="text-sm leading-relaxed">
          {result?.status === 'found' ? (
            <ul className="list-disc space-y-1.5 pl-5 marker:text-emerald-400/70">
              {result.meanings.map((meaning) => <li key={meaning}>{meaning}</li>)}
            </ul>
          ) : result ? (
            <p className="text-amber-300">
              {result.status === 'unavailable' && offlineEnabled && !useOnline && !dictionaryFallback
                ? '离线词库暂不可用，请检查实验性功能中的安装状态。'
                : lookupMessages[result.status]}
            </p>
          ) : (
            <p className="flex items-center gap-2 text-zinc-400">
              <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
              正在查词…
            </p>
          )}
        </div>}
        {result?.status === 'found' && <p className="text-xs text-zinc-500">{result.source === 'offline' ? 'ECDICT · 候选义项' : '有道词典'}</p>}
        {(gloss?.pos || gloss?.meaning) && (
          <div className="space-y-1 rounded-md border border-white/[0.08] px-3 py-2 text-sm text-zinc-200">
            {gloss.phrase && <p className="font-medium">{gloss.phrase}</p>}
            {gloss.pos && <p className="text-xs text-zinc-400">词性 {gloss.pos}</p>}
            {gloss.meaning && <p>{gloss.meaning}</p>}
          </div>
        )}
        {sentence && (
          <div className="space-y-2 border-t border-white/[0.08] pt-3">
            <p className="text-xs leading-relaxed text-zinc-400">{sentence}</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={contextLoading}
                onClick={() => void explain('ollama')}
                className="cursor-pointer rounded-md border border-emerald-400/25 px-2.5 py-1.5 text-xs text-emerald-300 hover:bg-emerald-400/10 disabled:cursor-wait"
              >
                本地语境解释
              </button>
              {cloudEnabled && (
                <button
                  type="button"
                  disabled={contextLoading}
                  title="将此句和选中词发送给已配置的云端模型"
                  onClick={() => void explain('cloud')}
                  className="cursor-pointer rounded-md border border-white/[0.08] px-2.5 py-1.5 text-xs text-zinc-300 hover:bg-white/[0.06] disabled:cursor-wait"
                >
                  云端语境解释
                </button>
              )}
            </div>
            <div aria-live="polite" className="text-sm text-zinc-200">
              {contextLoading && '正在判断语境义…'}
              {contextMeaning}
              {contextError && <span className="text-amber-300">{contextError}</span>}
            </div>
          </div>
        )}
      </div>
    </dialog>
  );
}
