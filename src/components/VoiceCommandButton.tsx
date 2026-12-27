import React, { useEffect, useRef, useState } from "react";
import { Mic } from "lucide-react";
import { playChime, prepareChime } from "../lib/chime";
import {
  isReplyEcho,
  isSpokenEcho,
  isSpeechRecognitionSupported,
  speakKorean,
  stopSpeaking,
  VOICE_CAPTION_RESULT_MS,
  VOICE_CAPTION_WAITING_MS,
} from "../lib/voiceCommand";

/** 결과 안내를 읽은 직후 이 시간 안에 들린 같은 말은 앱 목소리로 본다. */
const ECHO_WINDOW_MS = 4000;

export interface VoiceReply {
  message: string;
  listenAgain?: boolean;
  /** 화면 글과 다르게 짧게 읽을 말. 빈 문자열이면 읽지 않는다. */
  speech?: string;
}

interface SpeechResultEvent {
  results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
}

interface SpeechErrorEvent {
  error?: string;
}

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: SpeechResultEvent) => void) | null;
  onerror: ((event: SpeechErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

function recognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const host = window as Window & {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return host.SpeechRecognition || host.webkitSpeechRecognition || null;
}

export function VoiceMicButtonView({
  listening,
  session,
  heard,
  alternatives,
  message,
  continuous,
  onPress,
  onToggleContinuous,
  onDismissCaption,
}: {
  listening: boolean;
  session: boolean;
  heard: string;
  alternatives: string[];
  message: string;
  continuous: boolean;
  onPress: () => void;
  onToggleContinuous: () => void;
  onDismissCaption: () => void;
}) {
  const armed = listening || session;
  const caption = heard || message;
  return (
    <>
      {caption && (
        <button
          type="button"
          onClick={onDismissCaption}
          aria-label="음성 안내 닫기"
          className="fixed top-[6.25rem] left-3 z-[80] w-[min(18rem,calc(100vw-1.5rem))] rounded-2xl bg-stone-950/95 px-3 py-2 text-left text-white shadow-xl sm:top-20"
        >
          <p className="text-xs font-black text-stone-300">들음</p>
          <p className="text-xl font-black leading-snug">{heard || "…"}</p>
          {alternatives.length > 1 && (
            <p className="mt-0.5 text-xs font-bold text-stone-300">
              다른 후보 {alternatives.slice(1).join(" / ")}
            </p>
          )}
          <p className="mt-1 text-xs font-black text-stone-300">해석</p>
          <p className="text-xl font-black leading-snug">{message || "…"}</p>
        </button>
      )}
      <div className="fixed right-3 bottom-[max(4.75rem,calc(env(safe-area-inset-bottom)+0.5rem))] z-[80] flex flex-col items-end gap-2">
        <button
          type="button"
          onClick={onToggleContinuous}
          aria-pressed={continuous}
          className={
            continuous
              ? "rounded-full bg-rose-600 px-3 py-2 text-sm font-black text-white shadow-xl"
              : "rounded-full bg-white px-3 py-2 text-sm font-black text-stone-900 shadow-xl ring-2 ring-stone-900"
          }
        >
          계속 듣기
        </button>
        <button
          type="button"
          onClick={onPress}
          aria-pressed={armed}
          aria-label={listening ? "음성 명령 듣는 중" : "음성 명령"}
          title="마이크를 누르고 말하세요. 예: 민주 룸세븐 초이스"
          className={
            armed
              ? "relative flex h-[4.75rem] w-[4.75rem] items-center justify-center rounded-full bg-rose-600 text-white shadow-2xl ring-4 ring-rose-300 active:scale-95"
              : "flex h-[4.75rem] w-[4.75rem] items-center justify-center rounded-full bg-stone-900 text-white shadow-2xl active:scale-95"
          }
        >
          {listening && (
            <span className="absolute inset-0 animate-ping rounded-full bg-rose-500/70" />
          )}
          <span className="relative flex flex-col items-center gap-0.5">
            <Mic className="h-7 w-7" />
            <span className="text-[10px] font-black leading-none">
              {listening ? "듣는 중" : session ? "계속" : "음성"}
            </span>
          </span>
        </button>
      </div>
    </>
  );
}

export function VoiceCommandButton({
  onCommand,
  onPendingExpired,
}: {
  /** showProgress: 저장이 끝나기 전에 알아들은 내용을 화면에 먼저 보인다. */
  onCommand: (
    transcripts: string[],
    showProgress: (text: string) => void,
  ) => Promise<VoiceReply>;
  onPendingExpired?: () => void;
}) {
  const [listening, setListening] = useState(false);
  const [session, setSession] = useState(false);
  const [continuous, setContinuous] = useState(true);
  const [heard, setHeard] = useState("");
  const [alternatives, setAlternatives] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const onCommandRef = useRef(onCommand);
  const aliveRef = useRef(true);
  const continuousRef = useRef(true);
  const sessionRef = useRef(false);
  const stopRef = useRef(false);
  const listeningRef = useRef(false);
  const stickyRef = useRef(false);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const waitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** 방금 읽은 결과 안내. 다음 듣기에서 되돌아온 앱 목소리를 거른다. */
  const lastReplyRef = useRef({ text: "", endedAt: 0 });
  const lastQuestionRef = useRef("");
  /** 마이크를 다시 누르면 앞선 명령이 끝나도 듣기를 이어서 시작하지 않는다. */
  const pressRef = useRef(0);
  const onPendingExpiredRef = useRef(onPendingExpired);
  onCommandRef.current = onCommand;
  onPendingExpiredRef.current = onPendingExpired;

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      if (waitTimerRef.current) clearTimeout(waitTimerRef.current);
      recognitionRef.current?.abort();
      recognitionRef.current = null;
    };
  }, []);

  if (!isSpeechRecognitionSupported()) return null;

  const clearHideTimer = () => {
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    hideTimerRef.current = null;
  };

  const clearWaitTimer = () => {
    if (waitTimerRef.current) clearTimeout(waitTimerRef.current);
    waitTimerRef.current = null;
  };

  const hideCaption = () => {
    setHeard("");
    setMessage("");
    setAlternatives([]);
  };

  const showMessage = (text: string, waiting = false) => {
    if (!aliveRef.current) return;
    setMessage(text);
    clearHideTimer();
    if (waiting) {
      stickyRef.current = true;
      clearWaitTimer();
      const expireWaiting = () => {
        if (listeningRef.current) {
          waitTimerRef.current = setTimeout(expireWaiting, VOICE_CAPTION_RESULT_MS);
          return;
        }
        stickyRef.current = false;
        if (!aliveRef.current) return;
        hideCaption();
        onPendingExpiredRef.current?.();
      };
      waitTimerRef.current = setTimeout(expireWaiting, VOICE_CAPTION_WAITING_MS);
      return;
    }
    stickyRef.current = false;
    clearWaitTimer();
    hideTimerRef.current = setTimeout(() => {
      if (!aliveRef.current) return;
      hideCaption();
    }, VOICE_CAPTION_RESULT_MS);
  };

  const showProgress = (text: string) => {
    if (!aliveRef.current) return;
    clearHideTimer();
    setMessage(text);
  };

  const isOwnVoice = (text: string) =>
    Date.now() - lastReplyRef.current.endedAt < ECHO_WINDOW_MS &&
    isReplyEcho(text, lastReplyRef.current.text);

  const dismissCaption = () => {
    clearHideTimer();
    hideCaption();
  };

  const start = () => {
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    recognitionRef.current?.abort();
    const recognition = new Ctor();
    recognition.lang = "ko-KR";
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 5;
    let finalAlternatives: string[] = [];
    let latestText = "";
    let lastInterim = "";
    let sawError = false;

    recognition.onstart = () => {
      if (!aliveRef.current) return;
      listeningRef.current = true;
      setListening(true);
      setHeard("듣는 중");
    };
    recognition.onresult = (event) => {
      const finals: string[][] = [];
      let interim = "";
      for (let i = 0; i < event.results.length; i++) {
        const result = event.results[i];
        if (!result.isFinal) {
          interim += result[0]?.transcript || "";
          continue;
        }
        const row: string[] = [];
        for (let j = 0; j < result.length; j++) {
          const text = result[j]?.transcript?.trim();
          if (text) row.push(text);
        }
        if (row.length > 0) finals.push(row);
      }
      if (interim.trim()) lastInterim = interim.trim();
      if (finals.length === 0) {
        latestText = interim.trim();
      } else {
        const width = Math.max(...finals.map((row) => row.length));
        const combined: string[] = [];
        for (let j = 0; j < width; j++) {
          const sentence = finals
            .map((row) => row[j] || row[0])
            .join(" ")
            .trim();
          if (sentence && !combined.includes(sentence)) combined.push(sentence);
        }
        finalAlternatives = combined;
        latestText = combined[0] || interim.trim();
      }
      if (latestText && aliveRef.current) {
        if (!stickyRef.current) clearHideTimer();
        setHeard(latestText);
      }
    };
    recognition.onerror = (event) => {
      if (!aliveRef.current || event.error === "aborted") return;
      if (event.error === "no-speech" && continuousRef.current && sessionRef.current) return;
      sawError = true;
      const wasWaiting = stickyRef.current;
      const text =
        event.error === "not-allowed" || event.error === "service-not-allowed"
          ? "마이크 권한이 필요합니다"
          : "다시 말해 주세요";
      speakKorean(text);
      showMessage(text);
      if (wasWaiting) onPendingExpiredRef.current?.();
    };
    recognition.onend = () => {
      if (recognitionRef.current && recognitionRef.current !== recognition) return;
      recognitionRef.current = null;
      if (!aliveRef.current) return;
      listeningRef.current = false;
      setListening(false);
      if (stopRef.current) {
        stopRef.current = false;
        sessionRef.current = false;
        setSession(false);
        return;
      }
      if (sawError) {
        sessionRef.current = false;
        setSession(false);
        return;
      }
      const transcripts: string[] = [];
      const pushTranscript = (value: string) => {
        const text = value.trim();
        if (text && !transcripts.includes(text)) transcripts.push(text);
      };
      for (const alternative of finalAlternatives) pushTranscript(alternative);
      pushTranscript(latestText);
      if (stickyRef.current) pushTranscript(lastInterim);
      if (transcripts.length === 0) {
        if (continuousRef.current && sessionRef.current) {
          window.setTimeout(() => {
            if (aliveRef.current && sessionRef.current && !stopRef.current) start();
          }, 250);
          return;
        }
        const wasWaiting = stickyRef.current;
        const text = "다시 말해 주세요";
        speakKorean(text);
        showMessage(text);
        if (wasWaiting) onPendingExpiredRef.current?.();
        return;
      }
      // 첫 후보가 앱 목소리면 나머지 후보도 같은 소리를 잘못 받아 적은 것이다.
      if (!stickyRef.current && isOwnVoice(transcripts[0])) {
        setHeard("");
        if (sessionRef.current) start();
        return;
      }
      // 질문이 되돌아온 소리는 명령 처리 쪽에서 거르고 다시 듣는다. 알아들은 것처럼 울리지 않게만 한다.
      if (!stickyRef.current || !isSpokenEcho(transcripts[0], lastQuestionRef.current)) playChime();
      setHeard(transcripts[0]);
      setAlternatives(transcripts);
      const press = pressRef.current;
      void onCommandRef
        .current(transcripts, showProgress)
        .catch((): VoiceReply => ({ message: "저장 실패" }))
        .then(async ({ message: text, listenAgain = false, speech = text }) => {
          if (text) showMessage(text, listenAgain);
          if (listenAgain && speech) lastQuestionRef.current = speech;
          if (press === pressRef.current && speech) {
            await speakKorean(speech);
            if (!listenAgain) lastReplyRef.current = { text: speech, endedAt: Date.now() };
          }
          if (press !== pressRef.current || !aliveRef.current) return;
          if (listenAgain || (continuousRef.current && sessionRef.current)) {
            start();
            return;
          }
          sessionRef.current = false;
          setSession(false);
        });
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      recognitionRef.current = null;
      setListening(false);
      const text = "다시 말해 주세요";
      speakKorean(text);
      showMessage(text);
    }
  };

  const onPress = () => {
    pressRef.current += 1;
    if (listening || sessionRef.current) {
      stopSpeaking();
      stopRef.current = true;
      sessionRef.current = false;
      setSession(false);
      recognitionRef.current?.abort();
      setListening(false);
      return;
    }
    prepareChime();
    stopSpeaking();
    stopRef.current = false;
    sessionRef.current = continuousRef.current;
    setSession(continuousRef.current);
    start();
  };

  const onToggleContinuous = () => {
    const next = !continuousRef.current;
    continuousRef.current = next;
    setContinuous(next);
    if (!next) {
      pressRef.current += 1;
      stopSpeaking();
      stopRef.current = true;
      sessionRef.current = false;
      setSession(false);
      recognitionRef.current?.abort();
      setListening(false);
    }
  };

  return (
    <VoiceMicButtonView
      listening={listening}
      session={session}
      heard={heard}
      alternatives={alternatives}
      message={message}
      continuous={continuous}
      onPress={onPress}
      onToggleContinuous={onToggleContinuous}
      onDismissCaption={dismissCaption}
    />
  );
}
