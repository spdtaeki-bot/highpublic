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
  message,
  onPress,
}: {
  listening: boolean;
  message: string;
  onPress: () => void;
}) {
  return (
    <div className="fixed right-3 bottom-[max(9.5rem,env(safe-area-inset-bottom))] z-[80] flex flex-col items-end gap-2">
      {message && (
        <div
          role="status"
          aria-live="polite"
          className="max-w-[16rem] rounded-2xl bg-stone-900/95 px-3 py-2 text-sm font-black text-white shadow-xl"
        >
          {message}
        </div>
      )}
      <button
        type="button"
        onClick={onPress}
        aria-pressed={listening}
        aria-label={listening ? "음성 명령 듣는 중" : "음성 명령"}
        title="마이크를 누르고 말하세요. 예: 민주 룸세븐 초이스"
        className={
          listening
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
            {listening ? "듣는 중" : "음성"}
          </span>
        </span>
      </button>
    </div>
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
  const [message, setMessage] = useState("");
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const onCommandRef = useRef(onCommand);
  const aliveRef = useRef(true);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  onCommandRef.current = onCommand;

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      recognitionRef.current?.abort();
      recognitionRef.current = null;
    };
  }, []);

  if (!isSpeechRecognitionSupported()) return null;

  const showMessage = (text: string, hold = false) => {
    if (!aliveRef.current) return;
    setMessage(text);
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    hideTimerRef.current = setTimeout(() => {
      if (aliveRef.current) setMessage("");
    }, hold ? 20000 : 4500);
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
      setMessage("듣는 중");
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
      if (latestText && aliveRef.current) setMessage(latestText);
    };
    recognition.onerror = (event) => {
      sawError = true;
      if (!aliveRef.current || event.error === "aborted") return;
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
      if (sawError) return;
      const transcripts = finalAlternatives.length > 0 ? finalAlternatives : latestText ? [latestText] : [];
      if (transcripts.length === 0) {
        const text = "다시 말해 주세요";
        speakKorean(text);
        showMessage(text);
        return;
      }
      void onCommandRef
        .current(transcripts)
        .then((result) => {
          const text = typeof result === "string" ? result : result.message;
          const listenAgain = typeof result === "object" && !!result.listenAgain;
          if (text) showMessage(text, listenAgain);
          if (listenAgain && aliveRef.current) start();
        })
        .catch(() => {
          const text = "저장 실패";
          speakKorean(text);
          showMessage(text);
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
    if (listening) {
      recognitionRef.current?.stop();
      return;
    }
    start();
  };

  return <VoiceMicButtonView listening={listening} message={message} onPress={onPress} />;
}
