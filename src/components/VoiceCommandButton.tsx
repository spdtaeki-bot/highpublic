import React, { useEffect, useRef, useState } from "react";
import { Mic } from "lucide-react";
import { isSpeechRecognitionSupported, speakKorean } from "../lib/voiceCommand";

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
}: {
  listening: boolean;
  session: boolean;
  heard: string;
  alternatives: string[];
  message: string;
  continuous: boolean;
  onPress: () => void;
  onToggleContinuous: () => void;
}) {
  const armed = listening || session;
  return (
    <>
      {(heard || message) && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-3 left-3 right-24 z-[80] rounded-3xl bg-stone-950/95 px-4 py-3 text-white shadow-2xl"
        >
          <p className="text-sm font-black text-stone-300">들음</p>
          <p className="text-2xl font-black leading-tight">{heard || "…"}</p>
          {alternatives.length > 1 && (
            <p className="mt-1 text-sm font-bold text-stone-300">
              다른 후보 {alternatives.slice(1).join(" / ")}
            </p>
          )}
          <p className="mt-2 text-sm font-black text-stone-300">해석</p>
          <p className="text-2xl font-black leading-tight">{message || "…"}</p>
        </div>
      )}
      <div className="fixed right-3 bottom-[max(9.5rem,env(safe-area-inset-bottom))] z-[80] flex flex-col items-end gap-2">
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
}: {
  onCommand: (
    transcripts: string[],
  ) => Promise<string | { message: string; listenAgain?: boolean }>;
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
  onCommandRef.current = onCommand;

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      recognitionRef.current?.abort();
      recognitionRef.current = null;
    };
  }, []);

  if (!isSpeechRecognitionSupported()) return null;

  const showMessage = (text: string) => {
    if (!aliveRef.current) return;
    setMessage(text);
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
    let sawError = false;

    recognition.onstart = () => {
      if (!aliveRef.current) return;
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
      if (latestText && aliveRef.current) setHeard(latestText);
    };
    recognition.onerror = (event) => {
      if (!aliveRef.current || event.error === "aborted") return;
      if (event.error === "no-speech" && continuousRef.current && sessionRef.current) return;
      sawError = true;
      const text =
        event.error === "not-allowed" || event.error === "service-not-allowed"
          ? "마이크 권한이 필요합니다"
          : "다시 말해 주세요";
      speakKorean(text);
      showMessage(text);
    };
    recognition.onend = () => {
      if (recognitionRef.current === recognition) recognitionRef.current = null;
      if (!aliveRef.current) return;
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
      const transcripts = finalAlternatives.length > 0 ? finalAlternatives : latestText ? [latestText] : [];
      if (transcripts.length === 0) {
        if (continuousRef.current && sessionRef.current) {
          window.setTimeout(() => {
            if (aliveRef.current && sessionRef.current && !stopRef.current) start();
          }, 250);
          return;
        }
        const text = "다시 말해 주세요";
        speakKorean(text);
        showMessage(text);
        return;
      }
      setHeard(transcripts[0]);
      setAlternatives(transcripts);
      void onCommandRef
        .current(transcripts)
        .then((result) => {
          const text = typeof result === "string" ? result : result.message;
          const listenAgain = typeof result === "object" && !!result.listenAgain;
          if (text) showMessage(text);
          const keepGoing = listenAgain || (continuousRef.current && sessionRef.current);
          if (keepGoing && aliveRef.current && !stopRef.current) start();
          else {
            sessionRef.current = false;
            setSession(false);
          }
        })
        .catch(() => {
          const text = "저장 실패";
          speakKorean(text);
          showMessage(text);
          if (continuousRef.current && sessionRef.current && aliveRef.current && !stopRef.current) start();
          else setSession(false);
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
    if (listening || sessionRef.current) {
      stopRef.current = true;
      sessionRef.current = false;
      setSession(false);
      recognitionRef.current?.abort();
      setListening(false);
      return;
    }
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
    />
  );
}
