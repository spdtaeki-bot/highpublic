/**
 * 운전 중 음성 문장을 '이름 + (가게) + 동작'으로 해석한다.
 * 이름과 가게는 호출자가 넘긴 목록 안에서만 고르고, 새 가게나 인원을 만들지 않는다.
 * 저장은 하지 않는다. 화면은 이 결과가 가리키는 기존 초이스/진행/튕김 함수만 호출한다.
 */

import { pronunciationDistance, pronunciationSimilarity, pronounceKey } from "./voicePronounce";
import {
  checkFinishTime,
  formatSpokenTime,
  formatWorkLength,
  resolveSpokenTime,
  type SpokenTime,
  type VoiceClock,
} from "./voiceTime";

export interface VoiceRosterPerson {
  name: string;
  aliases: string[];
  inChoice: boolean;
  choiceEstablishment?: string;
  ongoingEstablishment?: string;
  /** 진행 중인 기록의 시작 시각 "HH:mm". 종료 시각을 맞춰 볼 때 쓴다. */
  ongoingStart?: string;
  /** 오늘 퇴근 처리된 사람. 없으면 퇴근 전으로 본다. */
  off?: boolean;
}

export interface VoiceContext {
  staff: VoiceRosterPerson[];
  establishments: string[];
  /** 오전/오후 없이 말한 시각을 읽을 때 쓰는 지금 시각 */
  clock?: VoiceClock;
}

type SpokenAction = "choice" | "cancel-choice" | "progress" | "bounce" | "finish" | "off" | "return";

export type VoiceActionKind =
  | "choice"
  | "cancel-choice"
  | "progress"
  | "progress-direct"
  | "bounce-choice"
  | "bounce-ongoing"
  | "bounce-new"
  | "bounce-split"
  | "finish"
  | "off"
  | "return";

export interface NameClarification {
  question: string;
  options: { name: string; speechName: string }[];
  action: SpokenAction;
  spokenStore: string;
  time?: SpokenTime;
  before: { name: string; speechName: string }[];
  afterTokens: string[];
}

export type VoiceDecision =
  | {
      ok: false;
      spoken: string;
      clarify?: NameClarification;
      score?: number;
      /** 말한 시각이 시작 시각과 맞지 않아 저장하지 않은 경우 */
      timeProblem?: boolean;
    }
  | {
      ok: true;
      action: VoiceActionKind;
      /** 한 명일 때의 기존 필드. 여러 명이면 첫 사람. */
      staffName: string;
      speechName: string;
      staffNames: string[];
      speechNames: string[];
      establishmentName: string;
      /** 말에서 고른 시각. 없으면 화면이 현재 시각을 쓴다. */
      time?: string;
      ongoingNames?: string[];
      waitingNames?: string[];
      spoken: string;
      /** 되물은 뒤 "응"으로 저장했을 때의 짧은 대답. 이름과 가게는 질문에서 이미 읽었다. */
      confirmedSpoken: string;
      /** 이름·가게·동작이 모두 정확히 맞으면 바로 저장한다. */
      confident: boolean;
      question: string;
      score?: number;
      /** 근무시간이나 시각이 이상해서 되묻는 경우 */
      timeProblem?: boolean;
    };

const CHO = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
const JUNG = "ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ";
const JONG = [
  "",
  "ㄱ",
  "ㄲ",
  "ㄳ",
  "ㄴ",
  "ㄵ",
  "ㄶ",
  "ㄷ",
  "ㄹ",
  "ㄺ",
  "ㄻ",
  "ㄼ",
  "ㄽ",
  "ㄾ",
  "ㄿ",
  "ㅀ",
  "ㅁ",
  "ㅂ",
  "ㅄ",
  "ㅅ",
  "ㅆ",
  "ㅇ",
  "ㅈ",
  "ㅊ",
  "ㅋ",
  "ㅌ",
  "ㅍ",
  "ㅎ",
];

const MATCH_THRESHOLD = 0.75;
const AMBIGUOUS_GAP = 0.1;

const CANONICAL_ACTION_TAILS = new Set([
  "튕김",
  "종료",
  "진행끝",
  "진행종료",
  "진행",
  "진행해",
  "진행요",
  "진행해요",
  "초이스",
  "초이스요",
  "초이스취소",
  "초이스를취소",
  "초이스취소요",
  "초이스취소해",
  "퇴근",
  "퇴근해",
  "퇴근요",
  "복귀",
  "복귀해",
  "복귀요",
]);

const ACTION_FORMS: { action: SpokenAction; forms: string[] }[] = [
  {
    action: "cancel-choice",
    forms: [
      "초이스를취소",
      "초이스취소해",
      "초이스취소요",
      "초이스취서",
      "초이스췌소",
      "쵸이스취소",
      "초이스취소",
    ],
  },
  {
    action: "choice",
    forms: ["초이스요", "쵸이스요", "초이쓰", "초이즈", "추이스", "쵸이스", "초이스", "초이"],
  },
  { action: "progress", forms: ["진행해요", "진행해", "진행요", "징행", "진형", "진헹", "진행"] },
  {
    action: "bounce",
    forms: [
      "튕김요",
      "팅김요",
      "튕겼어",
      "팅겼어",
      "튕겼",
      "팅겼",
      "튕겨",
      "팅겨",
      "띵김",
      "딩김",
      "튕김",
      "팅김",
      "티니",
      "팀김",
      "튕이",
      "팅이",
      "팀이",
      "띵",
      "튕",
      "팅",
      "팀",
      "팁",
      "핑",
      "퉁",
      "딩",
      "틴",
    ],
  },
  {
    action: "finish",
    forms: [
      "진행종료",
      "진행끝",
      "끝났어",
      "끝났다",
      "끝났음",
      "종료해",
      "종료요",
      "끝냈",
      "끝났",
      "끝남",
      "종료",
      "종로",
      "끗",
      "끈",
      "끝",
    ],
  },
  { action: "off", forms: ["퇴근해", "퇴근요", "퇴큰", "퇴끈", "퇴근"] },
  { action: "return", forms: ["복귀해", "복귀요", "복구이", "복귀"] },
];

export function collectVoiceAliases(
  fullName: string,
  parts: { main4: string; namePart: string },
): string[] {
  const aliases = new Set<string>();
  for (const value of [fullName, parts.main4, parts.namePart]) {
    const trimmed = value.trim();
    if (trimmed.length < 2) continue;
    aliases.add(trimmed);
    const squeezed = trimmed.replace(/\s+/g, "");
    if (squeezed.length >= 2) aliases.add(squeezed);
  }
  return Array.from(aliases);
}

/** 저장 완료, 취소, 실패 안내가 화면에 남는 시간. */
export const VOICE_CAPTION_RESULT_MS = 4000;
/** 맞습니까, 이름 고르기 대기가 이 시간이 지나면 안내와 함께 끝난다. */
export const VOICE_CAPTION_WAITING_MS = 12000;

/** 안내를 읽는 빠르기. 알아듣기 쉬운 범위에서 조금 빠르게 읽는다. */
const SPEECH_RATE = 1.15;

/**
 * 말이 끝났다는 신호 뒤에 다시 듣기까지 기다릴 시간.
 * 실제로 읽은 시간이 글자 수에 맞으면 잔향만 피하고 바로 듣는다.
 * 신호가 너무 일찍 온 기기에서는 아직 소리가 나고 있을 수 있어 예상 시간만큼 기다린다.
 */
export function speechTailWait(input: { started: boolean; elapsedMs: number; chars: number }): number {
  const { started, elapsedMs, chars } = input;
  if (started && elapsedMs >= chars * 60) return 200;
  const expectedMs = Math.min(6500, Math.max(800, chars * 150));
  return Math.max(0, expectedMs - elapsedMs) + 400;
}

/** 다 읽고, 마이크가 그 소리를 듣지 않을 만큼 지난 뒤 끝난다. */
export function speakKorean(text: string): Promise<void> {
  if (typeof window === "undefined" || !window.speechSynthesis || !text.trim()) {
    return Promise.resolve();
  }
  // 쉼표에서 쉬는 시간이 길어 소리로 읽을 때는 뺀다.
  const spoken = text.replace(/[,·]\s*/g, " ");
  return new Promise((resolve) => {
    let settled = false;
    let startedAt = 0;
    const requestedAt = Date.now();
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearInterval(keepAlive);
      const wait = speechTailWait({
        started: startedAt > 0,
        elapsedMs: Date.now() - (startedAt || requestedAt),
        chars: Array.from(spoken.replace(/\s/g, "")).length,
      });
      window.setTimeout(resolve, wait);
    };
    const utterance = new SpeechSynthesisUtterance(spoken);
    utterance.lang = "ko-KR";
    utterance.rate = SPEECH_RATE;
    utterance.onstart = () => {
      startedAt = Date.now();
    };
    utterance.onend = finish;
    utterance.onerror = finish;
    const keepAlive = window.setInterval(() => {
      if (window.speechSynthesis.speaking) window.speechSynthesis.resume();
    }, 250);
    window.speechSynthesis.cancel();
    window.setTimeout(() => window.speechSynthesis.speak(utterance), 40);
    window.setTimeout(finish, 8000);
  });
}

export function stopSpeaking() {
  if (typeof window !== "undefined") window.speechSynthesis?.cancel();
}

export function isSpeechRecognitionSupported(): boolean {
  if (typeof window === "undefined") return false;
  const host = window as Window & {
    SpeechRecognition?: unknown;
    webkitSpeechRecognition?: unknown;
  };
  return (
    typeof host.SpeechRecognition === "function" ||
    typeof host.webkitSpeechRecognition === "function"
  );
}

function interpretStructured(
  transcript: string,
  context: VoiceContext,
): VoiceDecision {
  const compactText = compact(transcript);
  if (!compactText) return { ok: false, spoken: "다시 말해 주세요" };

  const action = stripAction(compactText);
  if (!action) return { ok: false, spoken: "다시 말해 주세요" };
  if (!action.remainder) {
    return { ok: false, spoken: "이름을 말하지 않았습니다. 다시 말해 주세요" };
  }
  const actionTail = compactText.slice(-action.consumed);
  if (
    Array.from(actionTail).length <= 2 &&
    shortActionConflicts(transcript, actionTail, context)
  ) {
    return { ok: false, spoken: "동작이 이름이나 가게와 겹칩니다. 다시 말해 주세요" };
  }

  const spaced = removeTrailingCompact(normalize(transcript), compactText.slice(-action.consumed));
  const clock = extractTime(spaced, context);
  if (clock.error) return { ok: false, spoken: clock.error };

  const actionEstimated = !CANONICAL_ACTION_TAILS.has(actionTail);
  const tokens = splitPieces(clock.rest);
  if (tokens.length <= 1) {
    return interpretSingle(
      action.action,
      compact(clock.rest),
      context,
      actionEstimated,
      clock.time,
    );
  }

  const store = peelStore(tokens, context.establishments);
  if (store.status === "many") {
    return { ok: false, spoken: "가게가 여러 곳과 비슷합니다. 다시 말해 주세요" };
  }
  const nameTokens = store.status === "one" ? tokens.slice(0, -store.count) : tokens;
  if (nameTokens.length === 0) {
    return { ok: false, spoken: "이름을 말하지 않았습니다. 다시 말해 주세요" };
  }
  const spokenStore = store.status === "one" ? store.name : "";
  const resolved = resolvePeople(nameTokens, context.staff);
  if (resolved.ok === false) {
    if (resolved.nameClarify) {
      return {
        ok: false,
        spoken: resolved.nameClarify.question,
        clarify: {
          ...resolved.nameClarify,
          action: action.action,
          spokenStore,
          time: clock.time,
        },
      };
    }
    return { ok: false, spoken: resolved.spoken };
  }

  const storeEstimated = store.status === "one" && store.score < 1;
  return decideGroup(
    action.action,
    resolved.people,
    spokenStore,
    clock.time,
    actionEstimated || storeEstimated,
    context.clock,
  );
}

function isHangulSyllable(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return code >= 0xac00 && code <= 0xd7a3;
}

function personLooseOk(distance: number, similarity: number): boolean {
  if (distance === 0) return true;
  return similarity >= 0.5 && distance <= 4;
}

function storeLooseOk(distance: number, similarity: number): boolean {
  if (distance === 0) return true;
  return similarity >= 0.72 && distance <= 2;
}

interface GluePerson {
  person: VoiceRosterPerson;
  speechName: string;
  score: number;
  text: string;
}

interface GlueState {
  cost: number;
  exact: boolean;
  people: GluePerson[];
}

function relaxGlue(states: Array<GlueState | null>, index: number, next: GlueState) {
  const prev = states[index];
  if (
    !prev ||
    next.cost < prev.cost - 0.001 ||
    (Math.abs(next.cost - prev.cost) < 0.001 && next.people.length > prev.people.length)
  ) {
    states[index] = next;
  }
}

function matchActionSuffix(
  chars: string[],
  context: VoiceContext,
): { blocked: true } | { action: SpokenAction; form: string; length: number; exact: boolean } | null {
  const keys = new Set<string>();
  for (const person of context.staff) {
    const name = compact(person.name);
    if (name) keys.add(name);
    for (const alias of person.aliases) {
      const key = compact(alias);
      if (key) keys.add(key);
    }
  }
  for (const store of context.establishments) {
    const key = compact(store);
    if (key) keys.add(key);
  }
  let best: { action: SpokenAction; form: string; length: number; exact: boolean; cost: number } | null =
    null;
  for (const group of ACTION_FORMS) {
    for (const form of group.forms) {
      const formChars = Array.from(compact(form)).filter(isHangulSyllable);
      if (formChars.length === 0 || formChars.length > chars.length) continue;
      const lengths = formChars.length <= 1
        ? [formChars.length]
        : [formChars.length - 1, formChars.length, formChars.length + 1];
      for (const length of lengths) {
        if (length < 1 || length > chars.length) continue;
        const slice = chars.slice(chars.length - length).join("");
        const distance = pronunciationDistance(slice, form);
        const exact = distance === 0;
        if (!exact && (formChars.length <= 1 || distance > 1 || pronunciationSimilarity(slice, form) < 0.72)) {
          continue;
        }
        const cost = distance - length * 0.02;
        if (
          !best ||
          cost < best.cost - 0.001 ||
          (Math.abs(cost - best.cost) < 0.001 && length > best.length)
        ) {
          best = { action: group.action, form, length, exact, cost };
        }
      }
    }
  }
  if (!best) return null;
  const spoken = chars.slice(chars.length - best.length).join("");
  const spokenKey = pronounceKey(spoken);
  const soundsLikeName = Array.from(keys).some((key) => key.length <= 2 && pronounceKey(key) === spokenKey);
  if (best.length <= 2 && (keys.has(compact(spoken)) || keys.has(compact(best.form)) || soundsLikeName)) {
    return { blocked: true };
  }
  return best;
}

function segmentGluedNames(
  chars: string[],
  context: VoiceContext,
): { people: GluePerson[]; store?: { name: string; score: number }; exact: boolean } | null {
  const states: Array<GlueState | null> = Array(chars.length + 1).fill(null);
  states[0] = { cost: 0, exact: true, people: [] };
  const particles = ["이랑", "하고", "랑", "은", "는", "을", "를", "과", "와", "이", "가", "도", "요"];
  for (let index = 0; index < chars.length; index += 1) {
    const state = states[index];
    if (!state) continue;
    if (state.people.length > 0) {
      const rest = chars.slice(index).join("");
      for (const particle of particles) {
        if (!rest.startsWith(particle)) continue;
        relaxGlue(states, index + Array.from(particle).length, state);
      }
    }
    for (const person of context.staff) {
      for (const aliasRaw of person.aliases) {
        const alias = compact(aliasRaw);
        const aliasLen = Array.from(alias).filter(isHangulSyllable).length;
        if (aliasLen < 2) continue;
        for (const length of [aliasLen - 1, aliasLen, aliasLen + 1]) {
          if (length < 2 || index + length > chars.length) continue;
          const text = chars.slice(index, index + length).join("");
          const distance = pronunciationDistance(text, alias);
          const similarity = distance === 0 ? 1 : pronunciationSimilarity(text, alias);
          if (!personLooseOk(distance, similarity)) continue;
          relaxGlue(states, index + length, {
            cost: state.cost + distance,
            exact: state.exact && distance === 0,
            people: [
              ...state.people,
              {
                person,
                speechName: shortSpeechName(person, alias),
                score: distance === 0 ? 1 : similarity,
                text,
              },
            ],
          });
        }
      }
    }
  }

  let best: { cost: number; exact: boolean; people: GluePerson[]; store?: { name: string; score: number } } | null =
    null;
  const consider = (
    state: GlueState,
    store?: { name: string; score: number },
    storeDistance = 0,
  ) => {
    if (state.people.length === 0) return;
    const cost = state.cost + storeDistance;
    const candidate = {
      cost,
      exact: state.exact && (!store || store.score === 1),
      people: state.people,
      store,
    };
    if (!best || cost < best.cost - 0.001) {
      best = candidate;
      return;
    }
    if (Math.abs(cost - best.cost) > 0.001) return;
    const storeBetter = Boolean(store) && !best.store;
    const shorterStore = Boolean(store && best.store && store.name.length < best.store.name.length);
    if (storeBetter || shorterStore || state.people.length > best.people.length) best = candidate;
  };

  for (let index = 0; index <= chars.length; index += 1) {
    const state = states[index];
    if (!state) continue;
    if (index === chars.length) {
      consider(state);
      continue;
    }
    const rest = chars.slice(index).join("");
    const storeHits: { name: string; score: number; distance: number }[] = [];
    for (const storeName of context.establishments) {
      const distance = pronunciationDistance(rest, storeName);
      const similarity = distance === 0 ? 1 : pronunciationSimilarity(rest, storeName);
      if (!storeLooseOk(distance, similarity)) continue;
      storeHits.push({ name: storeName.trim(), score: similarity, distance });
    }
    storeHits.sort((a, b) => b.score - a.score || a.distance - b.distance);
    if (storeHits.length > 1 && storeHits[0].score - storeHits[1].score < 0.08) continue;
    if (storeHits[0]) {
      consider(
        state,
        { name: storeHits[0].name, score: storeHits[0].distance === 0 ? 1 : storeHits[0].score },
        storeHits[0].distance,
      );
    }
  }
  return best;
}

function guessSpokenAction(people: GluePerson[], store: string): SpokenAction {
  if (people.length > 0 && people.every((person) => person.person.inChoice)) return "progress";
  if (people.length > 0 && people.every((person) => Boolean(person.person.ongoingEstablishment?.trim()))) {
    return "finish";
  }
  if (people.length > 0 && people.every((person) => person.person.off)) return "return";
  if (store) return "choice";
  return "choice";
}

function tiedGluedPeople(
  people: GluePerson[],
  context: VoiceContext,
):
  | { kind: "many"; label: string }
  | {
      kind: "two";
      before: ResolvedPerson[];
      options: { name: string; speechName: string }[];
      after: string[];
    }
  | null {
  for (let index = 0; index < people.length; index += 1) {
    const hit = people[index];
    const scored: { person: VoiceRosterPerson; speechName: string; score: number }[] = [];
    for (const person of context.staff) {
      let best = 0;
      let speechName = person.name;
      for (const alias of person.aliases) {
        const distance = pronunciationDistance(hit.text, alias);
        const similarity = distance === 0 ? 1 : pronunciationSimilarity(hit.text, alias);
        if (similarity > best) {
          best = similarity;
          speechName = shortSpeechName(person, alias);
        }
      }
      if (best >= 0.5) scored.push({ person, speechName, score: best });
    }
    scored.sort((a, b) => b.score - a.score);
    const close: { person: VoiceRosterPerson; speechName: string }[] = [];
    const seen = new Set<string>();
    for (const item of scored) {
      if (scored[0].score - item.score >= 0.08) break;
      if (seen.has(item.person.name)) continue;
      seen.add(item.person.name);
      close.push({ person: item.person, speechName: item.speechName });
    }
    if (close.length > 2) return { kind: "many", label: close[0].speechName };
    if (close.length === 2) {
      return {
        kind: "two",
        before: people.slice(0, index).map((person) => ({
          person: person.person,
          speechName: person.speechName,
          score: person.score,
        })),
        options: clarificationOptions(close),
        after: people.slice(index + 1).map((person) => person.speechName),
      };
    }
  }
  return null;
}

function interpretGlued(transcript: string, context: VoiceContext): VoiceDecision | null {
  const clock = extractTime(normalize(transcript), context);
  if (clock.error) return { ok: false, spoken: clock.error };
  const chars = Array.from(compact(clock.rest)).filter(isHangulSyllable);
  if (chars.length < 2) return null;
  const matchedAction = matchActionSuffix(chars, context);
  if (matchedAction && "blocked" in matchedAction) return null;
  const action = matchedAction && "action" in matchedAction ? matchedAction : null;
  const prefix = chars.slice(0, chars.length - (action ? action.length : 0));
  if (prefix.length === 0) return null;
  const segmented = segmentGluedNames(prefix, context);
  if (!segmented) return null;

  const spokenAction = action ? action.action : guessSpokenAction(segmented.people, segmented.store?.name || "");
  const tie = tiedGluedPeople(segmented.people, context);
  if (tie?.kind === "many") {
    return {
      ok: false,
      spoken: `${tie.label}${subjectParticle(tie.label)} 여러 명입니다. 다시 말해 주세요`,
    };
  }
  if (tie?.kind === "two") {
    const pending = nameClarify(tie.before, tie.options, tie.after);
    return {
      ok: false,
      spoken: pending.question,
      score: 55,
      clarify: {
        ...pending,
        action: spokenAction,
        spokenStore: segmented.store?.name || "",
        time: clock.time,
      },
    };
  }

  const people = segmented.people.map((person) => ({
    person: person.person,
    speechName: person.speechName,
    score: person.score,
  }));
  const actionEstimated =
    !action || !action.exact || !CANONICAL_ACTION_TAILS.has(compact(action.form));
  const estimated = actionEstimated || !segmented.exact || Boolean(segmented.store && segmented.store.score < 1);
  const decision = decideGroup(
    spokenAction,
    people,
    segmented.store?.name || "",
    clock.time,
    estimated,
    context.clock,
  );
  if (decision.ok) return decision;
  if (!action && decision.spoken.includes("가게 이름")) {
    return accept("choice", people, "", "초이스", clock.time?.time, undefined, true);
  }
  return null;
}

function hearingRank(decision: VoiceDecision): number {
  const score = decision.score ?? 0;
  if (decision.ok && decision.confident) return 1000 + score;
  if (decision.ok) return 500 + score;
  if (decision.ok === false && decision.clarify) return 200 + score;
  return score;
}

export function interpretVoiceCommand(
  transcript: string,
  context: VoiceContext,
): VoiceDecision {
  const structured = interpretStructured(transcript, context);
  const glued = interpretGlued(transcript, context);
  if (!glued) return structured;
  return hearingRank(glued) > hearingRank(structured) ? glued : structured;
}

const YES_PHRASES = [
  "맞습니다",
  "맞아요",
  "맞아",
  "맞다",
  "답다",
  "어매아",
  "어말아",
  "오맞아",
  "매아",
  "오케이",
  "오케",
  "okay",
  "ok",
  "그래",
  "좋아",
  "예스",
  "저장",
  "진행해",
  "응응",
  "네네",
  "ㅇㅇ",
];

const YES_SHORT = ["응", "네", "예", "어", "웅", "언", "엉", "해"];

const NO_PHRASES = ["아니야", "아니요", "아니오", "아냐", "아니", "틀렸어", "틀려", "취소", "싫어", "아뇨"];

const NO_SHORT = ["노"];

export type VoiceReplyKind = "yes" | "no" | "ambiguous" | "other";

function replyKey(text: string): string {
  return compact(text).toLowerCase();
}

function hangulCount(text: string): number {
  return Array.from(replyKey(text)).filter((ch) => {
    const code = ch.charCodeAt(0);
    return code >= 0xac00 && code <= 0xd7a3;
  }).length;
}

function soundsLikePhrase(heard: string, phrase: string): boolean {
  const left = hangulCount(heard);
  const right = hangulCount(phrase);
  if (left === 0 || right === 0 || left > 6) return false;
  if (Math.abs(left - right) > 1) return false;
  const distance = pronunciationDistance(heard, phrase);
  const similarity = pronunciationSimilarity(heard, phrase);
  return distance <= 1 || (distance <= 2 && similarity >= 0.65);
}

function mentions(key: string, phrases: string[]): boolean {
  return phrases.some((phrase) => key.includes(replyKey(phrase)));
}

function mentionsShort(text: string, words: string[]): boolean {
  const key = replyKey(text);
  const tokens = normalize(text)
    .toLowerCase()
    .split(/\s+/)
    .map((token) => replyKey(token))
    .filter(Boolean);
  return words.some((word) => {
    const target = replyKey(word);
    return key === target || tokens.includes(target);
  });
}

export function classifyVoiceReply(text: string): VoiceReplyKind {
  const key = replyKey(text);
  if (!key) return "other";
  const yesPhrase = mentions(key, YES_PHRASES);
  const noPhrase = mentions(key, NO_PHRASES);
  const yesShort = mentionsShort(text, YES_SHORT);
  const noShort = mentionsShort(text, NO_SHORT);
  const yesFuzzy =
    !yesPhrase &&
    !yesShort &&
    ["어맞아", "맞아", "맞아요", "맞다", "그래", "오케이"].some((phrase) => soundsLikePhrase(key, phrase));
  const noFuzzy =
    !noPhrase &&
    !noShort &&
    ["아니야", "아니", "싫어", "취소"].some((phrase) => soundsLikePhrase(key, phrase));
  const yes = yesPhrase || yesShort || yesFuzzy;
  const no = noPhrase || noShort || noFuzzy;
  if (yes && no) return "ambiguous";
  if (no) return "no";
  if (yes) return "yes";
  return "other";
}

export function classifyVoiceReplies(texts: string[]): VoiceReplyKind {
  let yes = false;
  let no = false;
  let ambiguous = false;
  for (const text of texts) {
    const kind = classifyVoiceReply(text);
    if (kind === "yes") yes = true;
    if (kind === "no") no = true;
    if (kind === "ambiguous") ambiguous = true;
  }
  if (ambiguous || (yes && no)) return "ambiguous";
  if (no) return "no";
  if (yes) return "yes";
  return "other";
}

export function isSpokenEcho(heard: string, prompt: string): boolean {
  const key = replyKey(heard);
  if (!key) return false;
  if (key.includes("맞습니까") || key.includes("누구입니까") || key.includes("말씀해주세요")) return true;
  const question = replyKey(prompt);
  if (!question) return false;
  if (key === question) return true;
  return hangulCount(key) >= 4 && pronunciationSimilarity(key, question) >= 0.8;
}

const REPLY_ENDINGS = /(완료|실패|니다|주세요)$/;

/**
 * 앱이 방금 읽은 결과 안내를 마이크가 다시 들은 것인지.
 * 안내 전체이거나 안내의 끝부분일 때만 버린다. 같은 명령을 다시 말한 "박선아 종료"는
 * 안내 끝말이 없으므로 그대로 명령으로 남는다.
 */
export function isReplyEcho(heard: string, reply: string): boolean {
  const key = replyKey(heard);
  const spoken = replyKey(reply);
  if (!key || !spoken || !REPLY_ENDINGS.test(key)) return false;
  if (spoken.endsWith(key)) return true;
  return hangulCount(key) >= 4 && pronunciationSimilarity(key, spoken) >= 0.8;
}

export function interpretVoiceHearings(
  transcripts: string[],
  context: VoiceContext,
): VoiceDecision {
  const unique: string[] = [];
  for (const raw of transcripts) {
    const text = raw.trim();
    if (text && !unique.includes(text)) unique.push(text);
  }
  if (unique.length === 0) return { ok: false, spoken: "다시 말해 주세요" };
  const decisions = unique.map((text) => interpretVoiceCommand(text, context));
  // 시각이 이상해서 멈춘 말을, 시각만 다르게 들린 다른 후보로 저장하지 않는다.
  if (decisions[0].timeProblem) return decisions[0];
  let best = decisions[0];
  let bestRank = hearingRank(best);
  for (let index = 1; index < decisions.length; index += 1) {
    const rank = hearingRank(decisions[index]);
    if (rank > bestRank) {
      best = decisions[index];
      bestRank = rank;
    }
  }
  return best;
}

export function applyNameClarification(
  text: string,
  pending: NameClarification,
  context: VoiceContext,
): VoiceDecision | null {
  if (classifyVoiceReply(text) !== "other") return null;
  const key = compact(text);
  if (!key) return null;
  let chosen = pending.options.find(
    (option) => compact(option.speechName) === key || compact(option.name) === key,
  );
  if (!chosen) {
    const scored = pending.options
      .map((option) => ({
        option,
        score: Math.max(
          jamoSimilarity(key, compact(option.speechName)),
          jamoSimilarity(key, compact(option.name)),
        ),
      }))
      .sort((a, b) => b.score - a.score);
    if (
      scored[0] &&
      scored[0].score >= MATCH_THRESHOLD &&
      (scored.length < 2 || scored[0].score - scored[1].score >= AMBIGUOUS_GAP)
    ) {
      chosen = scored[0].option;
    }
  }
  if (!chosen) return null;
  const person = context.staff.find((member) => member.name === chosen.name);
  if (!person) return null;
  const before: ResolvedPerson[] = [];
  for (const item of pending.before) {
    const member = context.staff.find((staff) => staff.name === item.name);
    if (!member) return null;
    before.push({ person: member, speechName: item.speechName, score: 1 });
  }
  const after = pending.afterTokens.length
    ? resolvePeople(pending.afterTokens, context.staff)
    : { ok: true as const, people: [] as ResolvedPerson[] };
  if (after.ok === false) {
    if (after.nameClarify) {
      return {
        ok: false,
        spoken: after.nameClarify.question,
        clarify: {
          ...after.nameClarify,
          before: [...pending.before, { name: person.name, speechName: chosen.speechName }],
          action: pending.action,
          spokenStore: pending.spokenStore,
          time: pending.time,
        },
      };
    }
    return { ok: false, spoken: after.spoken };
  }
  const people = [
    ...before,
    { person, speechName: chosen.speechName, score: 1 },
    ...after.people.map((item) => ({ ...item, score: 1 })),
  ];
  const decision = decideGroup(pending.action, people, pending.spokenStore, pending.time, false, context.clock);
  if (decision.ok && !decision.timeProblem) return { ...decision, confident: true };
  return decision;
}

function interpretSingle(
  action: SpokenAction,
  remainder: string,
  context: VoiceContext,
  actionEstimated: boolean,
  time: SpokenTime | undefined,
): VoiceDecision {
  if (!remainder) return { ok: false, spoken: "이름을 말하지 않았습니다. 다시 말해 주세요" };

  const staffHit = matchStaff(remainder, context.staff);
  if (staffHit.status === "none") {
    const heard = stripNameParticle(remainder).slice(0, 8) || remainder.slice(0, 4);
    return {
      ok: false,
      spoken: heard
        ? `${heard}${objectParticle(heard)} 찾지 못했습니다. 다시 말해 주세요`
        : "다시 말해 주세요",
    };
  }
  if (staffHit.status === "many") {
    if (staffHit.options && staffHit.options.length === 2 && staffHit.consumed) {
      const storeQuery = stripFiller(remainder.slice(staffHit.consumed));
      const store = storeQuery ? matchCatalog(storeQuery, context.establishments) : null;
      if (!storeQuery || store?.status === "one") {
        const pending = nameClarify([], staffHit.options, []);
        return {
          ok: false,
          spoken: pending.question,
          clarify: {
            ...pending,
            action,
            spokenStore: store?.status === "one" ? store.name : "",
            time,
          },
        };
      }
    }
    const label = staffHit.speechName;
    return {
      ok: false,
      spoken: label
        ? `${label}${subjectParticle(label)} 여러 명입니다. 다시 말해 주세요`
        : "이름이 여러 명과 비슷합니다. 다시 말해 주세요",
    };
  }

  const person = staffHit.hit.person;
  const speechName = staffHit.hit.speechName;
  const storeQuery = stripFiller(remainder.slice(staffHit.hit.consumed));
  const store = storeQuery ? matchCatalog(storeQuery, context.establishments) : null;
  if (storeQuery && store?.status === "none") {
    return {
      ok: false,
      spoken: `${storeQuery}${objectParticle(storeQuery)} 찾지 못했습니다. 다시 말해 주세요`,
    };
  }
  if (storeQuery && store?.status === "many") {
    return { ok: false, spoken: "가게가 여러 곳과 비슷합니다. 다시 말해 주세요" };
  }
  const spokenStore = store?.status === "one" ? store.name : "";
  const storeEstimated = store?.status === "one" && store.score < 1;
  return decideGroup(
    action,
    [{ person, speechName, score: staffHit.hit.score }],
    spokenStore,
    time,
    actionEstimated || storeEstimated,
    context.clock,
  );
}

function decideGroup(
  action: SpokenAction,
  people: ResolvedPerson[],
  spokenStore: string,
  spokenTime: SpokenTime | undefined,
  estimated: boolean,
  clock: VoiceClock | undefined,
): VoiceDecision {
  const time = spokenTime?.time;
  const unique: ResolvedPerson[] = [];
  const seen = new Set<string>();
  for (const person of people) {
    if (seen.has(person.person.name)) continue;
    seen.add(person.person.name);
    unique.push(person);
  }
  const names = unique.map((person) => person.speechName);

  if (action === "choice") {
    if (!spokenStore) {
      return { ok: false, spoken: "가게 이름을 말하지 않았습니다. 다시 말해 주세요" };
    }
    // 이미 초이스인 사람이 섞이면 버튼은 새 초이스 대신 취소로 바뀐다.
    // 가게가 있는 말은 취소가 아니므로, 한 명이라도 초이스면 아무도 저장하지 않는다.
    const already = unique.filter((person) => person.person.inChoice);
    if (already.length > 0) {
      return {
        ok: false,
        spoken: `${listWithTopic(already.map((person) => person.speechName))} 이미 초이스 상태입니다`,
      };
    }
    return accept("choice", unique, spokenStore, "초이스", time, undefined, estimated);
  }

  if (action === "cancel-choice") {
    const missing = unique.filter((person) => !person.person.inChoice);
    if (missing.length > 0) {
      return {
        ok: false,
        spoken: `${listWithTopic(missing.map((person) => person.speechName))} 초이스 상태가 아닙니다`,
      };
    }
    return accept("cancel-choice", unique, "", "초이스 취소", undefined, undefined, estimated);
  }

  if (action === "progress") {
    const chosen = unique.filter((person) => person.person.inChoice);
    const waiting = unique.filter((person) => isWaiting(person.person));
    if (chosen.length > 0 && chosen.length < unique.length) {
      const others = unique.filter((person) => !person.person.inChoice);
      return {
        ok: false,
        spoken: `${listWithTopic(chosen.map((person) => person.speechName))} 초이스 상태이고 ${listWithTopic(others.map((person) => person.speechName))} 초이스 상태가 아닙니다. 같이 진행할 수 없습니다`,
      };
    }
    if (chosen.length === unique.length) {
      const choiceStores = unique
        .map((person) => person.person.choiceEstablishment?.trim() || "")
        .filter(Boolean);
      const distinct = Array.from(new Set(choiceStores));
      if (distinct.length > 1) {
        return {
          ok: false,
          spoken: "초이스 가게가 서로 다릅니다. 같은 가게인 사람만 진행할 수 있습니다",
        };
      }
      const choiceStore = distinct[0] || "";
      if (spokenStore && choiceStore && compact(spokenStore) !== compact(choiceStore)) {
        return {
          ok: false,
          spoken: `${listWithTopic(names)} ${choiceStore} 초이스입니다. ${withDirection(spokenStore)} 진행하지 않습니다`,
        };
      }
      const establishment = choiceStore || spokenStore;
      if (!establishment) {
        return { ok: false, spoken: "가게 이름을 말하지 않았습니다. 다시 말해 주세요" };
      }
      return accept("progress", unique, establishment, "진행", time, undefined, estimated);
    }
    if (waiting.length !== unique.length) {
      const busy = unique.filter((person) => person.person.ongoingEstablishment?.trim());
      if (busy.length === unique.length) {
        return {
          ok: false,
          spoken: `${listWithTopic(busy.map((person) => person.speechName))} 이미 진행 중입니다`,
        };
      }
      return {
        ok: false,
        spoken: `${names.join(", ")}의 상태가 달라 같이 진행할 수 없습니다`,
      };
    }
    if (!spokenStore) {
      return { ok: false, spoken: "가게 이름을 말해 주세요" };
    }
    return accept("progress-direct", unique, spokenStore, "진행", time, undefined, estimated);
  }

  if (action === "finish") {
    const missing = unique.filter((person) => !person.person.ongoingEstablishment?.trim());
    if (missing.length > 0) {
      return {
        ok: false,
        spoken: `${listWithTopic(missing.map((person) => person.speechName))} 진행 중이 아닙니다`,
      };
    }
    return acceptFinish(unique, spokenTime, estimated, clock);
  }

  if (action === "off") {
    const already = unique.filter((person) => person.person.off);
    if (already.length > 0) {
      return {
        ok: false,
        spoken: `${listWithTopic(already.map((person) => person.speechName))} 이미 퇴근했습니다`,
      };
    }
    return accept("off", unique, "", "퇴근", undefined, undefined, estimated);
  }

  if (action === "return") {
    const working = unique.filter((person) => !person.person.off);
    if (working.length > 0) {
      return {
        ok: false,
        spoken: `${listWithTopic(working.map((person) => person.speechName))} 퇴근 상태가 아닙니다`,
      };
    }
    return accept("return", unique, "", "복귀", undefined, undefined, estimated);
  }

  const inChoice = unique.filter((person) => person.person.inChoice);
  const notChoice = unique.filter((person) => !person.person.inChoice);
  if (inChoice.length > 0 && notChoice.length > 0) {
    return {
      ok: false,
      spoken: `${listWithTopic(inChoice.map((person) => person.speechName))} 초이스 상태이고 ${listWithTopic(notChoice.map((person) => person.speechName))} 초이스 상태가 아닙니다. 같은 상태의 인원만 튕김할 수 있습니다`,
    };
  }

  if (inChoice.length > 0) {
    const choiceStores = inChoice
      .map((person) => person.person.choiceEstablishment?.trim() || "")
      .filter(Boolean);
    const distinct = Array.from(new Set(choiceStores));
    if (distinct.length > 1) {
      return {
        ok: false,
        spoken: "초이스 가게가 서로 다릅니다. 같은 가게인 사람만 튕김할 수 있습니다",
      };
    }
    const establishment = spokenStore || distinct[0] || "";
    if (!establishment) {
      return { ok: false, spoken: "가게 이름을 말하지 않았습니다. 다시 말해 주세요" };
    }
    return accept("bounce-choice", unique, establishment, "튕김", time, undefined, estimated);
  }

  const ongoing = notChoice.filter((person) => person.person.ongoingEstablishment?.trim());
  const waiting = notChoice.filter((person) => !person.person.ongoingEstablishment?.trim());
  if (waiting.length > 0 && !spokenStore) {
    return { ok: false, spoken: "가게 이름을 말하지 않았습니다. 다시 말해 주세요" };
  }
  if (ongoing.length > 0 && waiting.length > 0) {
    return accept("bounce-split", unique, spokenStore, "튕김", time, {
      ongoingNames: ongoing.map((person) => person.person.name),
      waitingNames: waiting.map((person) => person.person.name),
    }, estimated);
  }
  if (ongoing.length > 0) {
    const stores = Array.from(
      new Set(ongoing.map((person) => person.person.ongoingEstablishment?.trim() || "").filter(Boolean)),
    );
    // 진행 중이던 사람의 튕김은 그 기록의 시작 시각을 쓰므로 말한 시각을 읽어 주지 않는다.
    return accept("bounce-ongoing", unique, stores.length === 1 ? stores[0] : "", "튕김", undefined, undefined, estimated);
  }
  return accept("bounce-new", unique, spokenStore, "튕김", time, undefined, estimated);
}

interface ResolvedPerson {
  person: VoiceRosterPerson;
  speechName: string;
  score: number;
}

function acceptFinish(
  people: ResolvedPerson[],
  spokenTime: SpokenTime | undefined,
  estimated: boolean,
  clock: VoiceClock | undefined,
): VoiceDecision {
  const names = people.map((person) => person.speechName).join(", ");
  const starts = people.flatMap((person) => person.person.ongoingStart || []);
  const check = checkFinishTime(spokenTime, starts, clock);
  if (check.status === "before-start") {
    return {
      ok: false,
      timeProblem: true,
      spoken: spokenTime
        ? `${names} 시작이 ${formatSpokenTime(check.startTime)}입니다. 이름과 종료 시각을 다시 말해 주세요`
        : `${names} 시작이 ${formatSpokenTime(check.startTime)}입니다. 지금 시각으로 종료할 수 없습니다. 이름과 종료 시각을 말해 주세요`,
    };
  }
  const decision = accept("finish", people, "", "종료", check.time, undefined, estimated);
  if (check.status === "ok" || !decision.ok) return decision;
  const when = check.time ? `${formatSpokenTime(check.time)} 종료` : "지금 종료";
  return {
    ...decision,
    confident: false,
    timeProblem: true,
    question:
      check.status === "too-long"
        ? `${names}, ${when}하면 ${formatWorkLength(check.minutes)}입니다. 맞습니까?`
        : `${names}, ${when}, 아직 안 된 시각입니다. 맞습니까?`,
  };
}

function accept(
  action: VoiceActionKind,
  people: ResolvedPerson[],
  establishmentName: string,
  label: string,
  time: string | undefined,
  extra?: { ongoingNames?: string[]; waitingNames?: string[] },
  estimated = false,
): VoiceDecision {
  const speechNames = people.map((person) => person.speechName);
  const staffNames = people.map((person) => person.person.name);
  const timedLabel = time ? `${formatSpokenTime(time)} ${label}` : label;
  const spoken = establishmentName
    ? `${speechNames.join(", ")}, ${establishmentName}, ${timedLabel} 완료`
    : `${speechNames.join(", ")}, ${timedLabel} 완료`;
  const question = spoken.replace(/ 완료$/, " 맞습니까?");
  const nameEstimated = people.some((person) => person.score < 1);
  return {
    ok: true,
    action,
    staffName: staffNames[0],
    speechName: speechNames[0],
    staffNames,
    speechNames,
    establishmentName,
    time,
    ongoingNames: extra?.ongoingNames,
    waitingNames: extra?.waitingNames,
    spoken,
    confirmedSpoken: `${timedLabel} 완료`,
    confident: !estimated && !nameEstimated,
    question,
    score: Math.round((estimated ? 40 : 80) + (people.reduce((sum, person) => sum + person.score, 0) / people.length) * 20),
  };
}

function nameQuestion(options: { name: string; speechName: string }[]): string {
  const joiner = hasBatchim(options[0].speechName) ? "과" : "와";
  return `${options[0].speechName}${joiner} ${options[1].speechName} 중 누구입니까?`;
}

function clarificationOptions(
  hits: { person: VoiceRosterPerson; speechName: string }[],
): { name: string; speechName: string }[] {
  const sameSpeech = hits.length === 2 && hits[0].speechName === hits[1].speechName;
  return hits.map((hit) => ({
    name: hit.person.name,
    speechName: sameSpeech ? hit.person.name : hit.speechName,
  }));
}

function nameClarify(
  before: ResolvedPerson[],
  options: { name: string; speechName: string }[],
  afterTokens: string[],
): Pick<NameClarification, "question" | "options" | "before" | "afterTokens"> {
  return {
    question: nameQuestion(options),
    options,
    before: before.map((person) => ({
      name: person.person.name,
      speechName: person.speechName,
    })),
    afterTokens,
  };
}

function resolvePeople(
  tokens: string[],
  roster: VoiceRosterPerson[],
):
  | { ok: true; people: ResolvedPerson[] }
  | {
      ok: false;
      spoken: string;
      nameClarify?: Pick<NameClarification, "question" | "options" | "before" | "afterTokens">;
    } {
  const people: ResolvedPerson[] = [];
  const problems: string[] = [];
  let index = 0;
  while (index < tokens.length) {
    let chosen: { person: VoiceRosterPerson; speechName: string; span: number; score: number } | null =
      null;
    let ambiguous: {
      speechName: string;
      span: number;
      options?: { name: string; speechName: string }[];
    } | null = null;
    const maxSpan = Math.min(3, tokens.length - index);
    for (let span = maxSpan; span >= 1; span -= 1) {
      const raw = tokens.slice(index, index + span).join("");
      const hit = matchNameQuery(raw, roster);
      if (hit.status === "one" && hit.score === 1) {
        chosen = { person: hit.person, speechName: hit.speechName, span, score: 1 };
        break;
      }
      if (hit.status === "many" && !ambiguous) {
        ambiguous = { speechName: hit.speechName, span, options: hit.options };
      }
      if (hit.status === "one" && !chosen) {
        chosen = { person: hit.person, speechName: hit.speechName, span, score: hit.score };
      }
    }
    if (chosen && (chosen.score === 1 || !ambiguous)) {
      people.push({ person: chosen.person, speechName: chosen.speechName, score: chosen.score });
      index += chosen.span;
      continue;
    }
    if (ambiguous) {
      if (ambiguous.options && ambiguous.options.length === 2 && problems.length === 0) {
        const pending = nameClarify(people, ambiguous.options, tokens.slice(index + ambiguous.span));
        return { ok: false, spoken: pending.question, nameClarify: pending };
      }
      problems.push(`${ambiguous.speechName}${subjectParticle(ambiguous.speechName)} 여러 명입니다`);
      index += ambiguous.span;
      continue;
    }
    const heard = stripNameParticle(tokens[index]) || tokens[index];
    problems.push(`${heard}${objectParticle(heard)} 찾지 못했습니다`);
    index += 1;
  }
  if (problems.length > 0) {
    return { ok: false, spoken: `${problems.join(". ")}. 다시 말해 주세요` };
  }
  if (people.length === 0) {
    return { ok: false, spoken: "이름을 말하지 않았습니다. 다시 말해 주세요" };
  }
  return { ok: true, people };
}

function peelStore(
  tokens: string[],
  establishments: string[],
): { status: "none" } | { status: "many" } | { status: "one"; name: string; count: number; score: number } {
  let best: { name: string; count: number; score: number } | null = null;
  const limit = Math.min(3, tokens.length - 1);
  for (let count = limit; count >= 1; count -= 1) {
    const chunk = tokens.slice(-count);
    for (const query of storeQueries(chunk)) {
      const match = matchCatalog(query, establishments);
      if (match.status === "many" && count === 1 && !best) {
        return { status: "many" };
      }
      if (match.status !== "one") continue;
      if (
        !best ||
        match.score > best.score + 0.001 ||
        (Math.abs(match.score - best.score) <= 0.001 && count > best.count)
      ) {
        best = { name: match.name, count, score: match.score };
      }
    }
  }
  if (!best) return { status: "none" };
  return { status: "one", name: best.name, count: best.count, score: best.score };
}

function storeQueries(chunk: string[]): string[] {
  const joined = compact(chunk.join(""));
  const queries = new Set<string>([joined, chunk.join(" ")]);
  const stripped = joined.replace(/(으로|에서|로|에|요|좀)+$/g, "");
  if (stripped.length >= 1) queries.add(stripped);
  return Array.from(queries).filter(Boolean);
}

function matchNameQuery(
  raw: string,
  roster: VoiceRosterPerson[],
):
  | { status: "one"; person: VoiceRosterPerson; speechName: string; score: number }
  | { status: "many"; speechName: string; options?: { name: string; speechName: string }[] }
  | { status: "none" } {
  const full = scoreName(compact(raw), roster);
  const strippedText = stripNameParticle(compact(raw));
  const stripped = strippedText === compact(raw) ? full : scoreName(strippedText, roster);
  if (full.status === "one" && full.score === 1) return full;
  if (stripped.status === "one" && stripped.score === 1) return stripped;
  if (full.status === "many" || stripped.status === "many") {
    const many = stripped.status === "many" ? stripped : full;
    return many.status === "many" ? many : { status: "many", speechName: "" };
  }
  const options = [full, stripped].filter(
    (hit): hit is { status: "one"; person: VoiceRosterPerson; speechName: string; score: number } =>
      hit.status === "one",
  );
  if (options.length === 0) return { status: "none" };
  options.sort((a, b) => b.score - a.score);
  if (
    options.length > 1 &&
    options[0].person.name !== options[1].person.name &&
    options[0].score - options[1].score < AMBIGUOUS_GAP
  ) {
    return {
      status: "many",
      speechName: options[0].speechName,
      options:
        options.length === 2 ? clarificationOptions(options) : undefined,
    };
  }
  return options[0];
}

function scoreName(
  needle: string,
  roster: VoiceRosterPerson[],
):
  | { status: "one"; person: VoiceRosterPerson; speechName: string; score: number }
  | { status: "many"; speechName: string; options?: { name: string; speechName: string }[] }
  | { status: "none" } {
  if (needle.length < 2) return { status: "none" };
  const hits: { person: VoiceRosterPerson; score: number; speechName: string }[] = [];
  for (const person of roster) {
    let best = 0;
    let aliasUsed = needle;
    for (const aliasRaw of person.aliases) {
      const alias = compact(aliasRaw);
      if (alias.length < 2 || Math.abs(alias.length - needle.length) > 2) continue;
      const score = alias === needle ? 1 : jamoSimilarity(needle, alias);
      if (score > best) {
        best = score;
        aliasUsed = alias;
      }
    }
    if (best < MATCH_THRESHOLD) continue;
    hits.push({ person, score: best, speechName: shortSpeechName(person, aliasUsed) });
  }
  if (hits.length === 0) return { status: "none" };
  hits.sort((a, b) => b.score - a.score);
  const best = hits[0];
  if (best.score === 1) {
    const exact = dedupeNameHits(hits.filter((hit) => hit.score === 1));
    if (exact.length > 1) {
      return {
        status: "many",
        speechName: best.speechName,
        options: exact.length === 2 ? clarificationOptions(exact) : undefined,
      };
    }
    return { status: "one", ...best };
  }
  const rival = hits.find(
    (hit) => hit.person.name !== best.person.name && best.score - hit.score < AMBIGUOUS_GAP,
  );
  if (rival) {
    const close = dedupeNameHits(
      hits.filter((hit) => best.score - hit.score < AMBIGUOUS_GAP),
    );
    return {
      status: "many",
      speechName: best.speechName,
      options: close.length === 2 ? clarificationOptions(close) : undefined,
    };
  }
  return { status: "one", ...best };
}

function dedupeNameHits(
  hits: { person: VoiceRosterPerson; speechName: string; score: number }[],
): { person: VoiceRosterPerson; speechName: string; score: number }[] {
  const seen = new Set<string>();
  const unique = [];
  for (const hit of hits) {
    if (seen.has(hit.person.name)) continue;
    seen.add(hit.person.name);
    unique.push(hit);
  }
  return unique;
}

function splitPieces(text: string): string[] {
  return text
    .split(/\s+/)
    .flatMap((token) => token.split(/이랑|하고|랑|과|와/))
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
}

function stripNameParticle(token: string): string {
  const value = compact(token);
  for (const particle of ["이랑", "하고", "랑", "은", "는", "을", "를", "과", "와", "이", "가", "도", "만"]) {
    if (value.endsWith(particle) && value.length - particle.length >= 2) {
      return value.slice(0, -particle.length);
    }
  }
  return value;
}

function isWaiting(person: VoiceRosterPerson): boolean {
  return !person.inChoice && !person.ongoingEstablishment?.trim() && !person.off;
}

function withDirection(word: string): string {
  return `${word}${hasBatchim(word) ? "으로" : "로"}`;
}

function listWithTopic(names: string[]): string {
  if (names.length === 0) return "";
  const last = names[names.length - 1];
  return `${names.join(", ")}${topicParticle(last)}`;
}

const HOUR_WORDS =
  "\\d{1,2}|열두|열한|스물|스무|이십|십이|십일|열|십|아홉|여덟|일곱|여섯|다섯|네|세|두|한|구|팔|칠|육|오|사|삼|이|일";
const MINUTE_WORDS =
  "\\d{1,2}|오십|사십|삼십|이십|십|쉰|마흔|서른|스물|스무|열|[가-힣]{1,3}";
const PERIOD_WORDS = "오전|오후|한밤|밤|저녁|새벽|아침|점심|낮";
const TIME_TAIL = "(?:\\s*(?:쯤|정도))?(?:에(?=\\s|$))?";

interface TimeMatch {
  index: number;
  length: number;
  period?: string;
  hour: string;
  minute?: string;
  colon?: boolean;
}

function findTimes(text: string, context: VoiceContext): TimeMatch[] {
  const found: TimeMatch[] = [];
  // "밤 10시"의 '밤'은 시각이지만 "달밤 10시"의 '밤'은 가게 이름이다.
  const readPeriod = (word: string | undefined, index: number) => {
    if (!word) return undefined;
    if (word === "오전" || word === "오후") return word;
    const attached = index > 0 && !/\s/.test(text[index - 1]);
    return attached || isKnownWord(word, context) ? undefined : word;
  };
  const push = (match: RegExpMatchArray, rest: Omit<TimeMatch, "index" | "length" | "period">) => {
    const index = match.index || 0;
    const period = readPeriod(match[1], index);
    const skipped = match[1] && !period ? match[1].length : 0;
    found.push({
      ...rest,
      period: period === "한밤" ? "밤" : period,
      index: index + skipped,
      length: match[0].length - skipped,
    });
  };

  const colon = new RegExp(`(${PERIOD_WORDS})?\\s*(\\d{1,2}):(\\d{2})(?:\\s*분)?${TIME_TAIL}`, "g");
  for (const match of text.matchAll(colon)) {
    push(match, { hour: match[2], minute: match[3], colon: true });
  }
  const spokenHour = new RegExp(
    `(${PERIOD_WORDS})?\\s*(${HOUR_WORDS})\\s*시(?:\\s*반|\\s*(${MINUTE_WORDS})\\s*분)?${TIME_TAIL}`,
    "g",
  );
  for (const match of text.matchAll(spokenHour)) {
    push(match, { hour: match[2], minute: match[0].includes("반") ? "반" : match[3] });
  }
  const named = new RegExp(
    `(^|\\s)(자정|정오)(?:\\s*(${MINUTE_WORDS})\\s*분)?${TIME_TAIL}(?=\\s|$)`,
    "g",
  );
  for (const match of text.matchAll(named)) {
    if (isKnownWord(match[2], context)) continue;
    found.push({
      index: (match.index || 0) + match[1].length,
      length: match[0].length - match[1].length,
      period: match[2] === "자정" ? "밤" : "낮",
      hour: "12",
      minute: match[3],
    });
  }
  return found;
}

function isKnownWord(word: string, context: VoiceContext): boolean {
  return (
    context.establishments.some((name) => compact(name) === word) ||
    context.staff.some((person) => person.aliases.some((alias) => compact(alias) === word))
  );
}

function extractTime(
  text: string,
  context: VoiceContext,
): { time?: SpokenTime; rest: string; error?: string } {
  const matches = findTimes(text, context);
  if (matches.length > 1) {
    return { rest: text, error: "시각이 여러 번입니다. 다시 말해 주세요" };
  }
  if (matches.length === 0) return { rest: text };
  const match = matches[0];
  const parsed = toSpokenTime(match, context.clock);
  if (!parsed) return { rest: text, error: "시각을 알아듣지 못했습니다. 다시 말해 주세요" };
  const rest = `${text.slice(0, match.index)} ${text.slice(match.index + match.length)}`
    .replace(/\s+/g, " ")
    .trim();
  return { time: parsed, rest };
}

function toSpokenTime(match: TimeMatch, clock: VoiceClock | undefined): SpokenTime | null {
  const hour = parseKoreanNumber(match.hour);
  if (hour == null) return null;
  let minute = 0;
  if (match.minute) {
    const parsedMinute = match.minute === "반" ? 30 : parseKoreanNumber(match.minute);
    if (parsedMinute == null) return null;
    minute = parsedMinute;
  }
  return resolveSpokenTime({
    meridiem: match.period,
    hour,
    minute,
    // "02:40"처럼 앞에 0이 붙으면 24시간제로 적힌 시각이다.
    is24Hour: !match.period && match.hour.length === 2 && match.hour.startsWith("0"),
    clock,
  });
}

function parseKoreanNumber(raw: string): number | null {
  if (/^\d+$/.test(raw)) return Number(raw);
  const ones: Record<string, number> = {
    영: 0, 공: 0, 일: 1, 한: 1, 이: 2, 두: 2, 삼: 3, 세: 3, 사: 4, 네: 4,
    오: 5, 다섯: 5, 육: 6, 여섯: 6, 칠: 7, 일곱: 7, 팔: 8, 여덟: 8, 구: 9, 아홉: 9,
  };
  const exact: Record<string, number> = {
    ...ones,
    십: 10, 열: 10, 십일: 11, 열한: 11, 십이: 12, 열두: 12,
    이십: 20, 스무: 20, 스물: 20, 삼십: 30, 서른: 30, 사십: 40, 마흔: 40, 오십: 50, 쉰: 50,
    이십일: 21, 이십이: 22, 이십삼: 23,
  };
  if (raw in exact) return exact[raw];
  const tens: Array<[string, number]> = [
    ["오십", 50], ["사십", 40], ["삼십", 30], ["이십", 20], ["십", 10],
    ["쉰", 50], ["마흔", 40], ["서른", 30], ["스물", 20], ["스무", 20], ["열", 10],
  ];
  for (const [prefix, value] of tens) {
    if (!raw.startsWith(prefix)) continue;
    const rest = raw.slice(prefix.length);
    if (!rest) return value;
    if (rest in ones) return value + ones[rest];
  }
  return null;
}

function shortActionConflicts(
  transcript: string,
  tail: string,
  context: VoiceContext,
): boolean {
  const keys = new Set<string>();
  for (const person of context.staff) {
    const name = compact(person.name);
    if (name) keys.add(name);
    for (const alias of person.aliases) {
      const key = compact(alias);
      if (key) keys.add(key);
    }
  }
  for (const store of context.establishments) {
    const key = compact(store);
    if (key) keys.add(key);
  }
  if (keys.has(tail)) return true;
  const tokens = normalize(transcript).split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return false;
  const last = compact(tokens[tokens.length - 1]);
  if (keys.has(last)) return true;
  if (last.endsWith(tail)) {
    const stem = last.slice(0, last.length - tail.length);
    if (stem && keys.has(stem + tail)) return true;
  }
  if (tokens.length >= 2) {
    const previous = compact(tokens[tokens.length - 2]);
    if (previous && keys.has(previous + tail)) return true;
  }
  return false;
}

function removeTrailingCompact(spaced: string, actionCompact: string): string {
  let end = spaced.length;
  let built = "";
  for (let index = spaced.length - 1; index >= 0 && built.length < actionCompact.length; index -= 1) {
    if (/\s/.test(spaced[index])) {
      end = index;
      continue;
    }
    built = spaced[index] + built;
    end = index;
  }
  if (built !== actionCompact && built.length !== actionCompact.length) return spaced;
  return spaced.slice(0, end).trim();
}

function stripAction(compactText: string): {
  action: SpokenAction;
  remainder: string;
  consumed: number;
} | null {
  let exact: { action: SpokenAction; consumed: number } | null = null;
  for (const group of ACTION_FORMS) {
    for (const form of group.forms) {
      if (!compactText.endsWith(form)) continue;
      if (compactText.length === form.length) continue;
      if (!exact || form.length > exact.consumed) {
        exact = { action: group.action, consumed: form.length };
      }
    }
  }
  if (exact) {
    return {
      action: exact.action,
      consumed: exact.consumed,
      remainder: compactText.slice(0, -exact.consumed),
    };
  }

  let best: { action: SpokenAction; score: number; consumed: number } | null =
    null;
  let runnerUp = 0;
  for (const length of [4, 3, 2]) {
    if (compactText.length <= length) continue;
    const tail = compactText.slice(-length);
    for (const group of ACTION_FORMS) {
      for (const form of group.forms) {
        if (compact(form).length < 3) continue;
        if (Math.abs(compact(form).length - length) > 1) continue;
        const score = jamoSimilarity(tail, compact(form));
        if (!best || score > best.score + 0.001) {
          runnerUp = best && best.action !== group.action ? best.score : runnerUp;
          best = { action: group.action, score, consumed: length };
        } else if (group.action !== best.action && score > runnerUp) {
          runnerUp = score;
        }
      }
    }
  }
  if (!best || best.score < 0.84) return null;
  if (best.score - runnerUp < AMBIGUOUS_GAP) return null;
  return {
    action: best.action,
    consumed: best.consumed,
    remainder: compactText.slice(0, -best.consumed),
  };
}

function matchStaff(
  body: string,
  roster: VoiceRosterPerson[],
):
  | { status: "one"; hit: { person: VoiceRosterPerson; speechName: string; consumed: number; score: number } }
  | {
      status: "many";
      speechName: string;
      consumed?: number;
      options?: { name: string; speechName: string }[];
    }
  | { status: "none" } {
  const hits: {
    person: VoiceRosterPerson;
    score: number;
    consumed: number;
    speechName: string;
  }[] = [];

  for (const person of roster) {
    let best: { score: number; consumed: number; alias: string } | null = null;
    for (const aliasRaw of person.aliases) {
      const alias = compact(aliasRaw);
      if (alias.length < 2 || alias.length > body.length) continue;
      const prefix = body.slice(0, alias.length);
      const score = prefix === alias ? 1 : jamoSimilarity(prefix, alias);
      if (score < MATCH_THRESHOLD) continue;
      if (
        !best ||
        score > best.score + 0.001 ||
        (Math.abs(score - best.score) <= 0.001 && alias.length > best.consumed)
      ) {
        best = { score, consumed: alias.length, alias };
      }
    }
    if (!best) continue;
    hits.push({
      person,
      score: best.score,
      consumed: best.consumed,
      speechName: shortSpeechName(person, best.alias),
    });
  }

  if (hits.length === 0) return { status: "none" };
  hits.sort((a, b) => b.score - a.score || b.consumed - a.consumed);
  const best = hits[0];
  if (best.score === 1) {
    const exactPeople = hits.filter((hit) => hit.score === 1 && hit.consumed === best.consumed);
    const names = new Set(exactPeople.map((hit) => hit.person.name));
    if (names.size > 1) {
      const options = clarificationOptions(exactPeople);
      return {
        status: "many",
        speechName: best.speechName,
        consumed: best.consumed,
        options: options.length === 2 ? options : undefined,
      };
    }
    return { status: "one", hit: best };
  }

  const rival = hits.find(
    (hit) => hit.person.name !== best.person.name && best.score - hit.score < AMBIGUOUS_GAP,
  );
  if (rival && rival.score >= MATCH_THRESHOLD) {
    const close = dedupeNameHits(hits.filter((hit) => best.score - hit.score < AMBIGUOUS_GAP));
    return {
      status: "many",
      speechName: best.speechName,
      consumed: close.every((hit) => hit.score === close[0].score) ? best.consumed : undefined,
      options: close.length === 2 ? clarificationOptions(close) : undefined,
    };
  }
  return { status: "one", hit: best };
}

function shortSpeechName(person: VoiceRosterPerson, matchedAlias: string): string {
  const matched = compact(matchedAlias);
  const shorter = person.aliases
    .map((alias) => compact(alias))
    .filter((alias) => alias.length >= 2 && (alias === matched || matched.endsWith(alias)))
    .sort((a, b) => a.length - b.length)[0];
  return shorter || matched;
}

function matchCatalog(
  query: string,
  names: string[],
): { status: "one"; name: string; score: number } | { status: "none" } | { status: "many" } {
  const needle = compact(query);
  if (!needle) return { status: "none" };
  const unique = new Map<string, string>();
  for (const name of names) {
    const trimmed = name.trim();
    if (!trimmed) continue;
    const key = compact(trimmed);
    const current = unique.get(key);
    if (!current || trimmed.length < current.length) unique.set(key, trimmed);
  }

  const exact = unique.get(needle);
  if (exact) return { status: "one", name: exact, score: 1 };

  const scored = Array.from(unique.entries())
    .map(([key, name]) => ({
      name,
      score: Math.abs(key.length - needle.length) > 2 ? 0 : jamoSimilarity(needle, key),
    }))
    .filter((item) => item.score >= MATCH_THRESHOLD)
    .sort((a, b) => b.score - a.score);

  if (scored.length === 0) return { status: "none" };
  if (scored.length > 1 && scored[0].score - scored[1].score < AMBIGUOUS_GAP) {
    return { status: "many" };
  }
  return { status: "one", name: scored[0].name, score: scored[0].score };
}

function heardName(transcript: string, actionConsumed: number): string {
  const compactText = compact(transcript);
  const remainder = compactText.slice(0, Math.max(0, compactText.length - actionConsumed));
  const spaced = normalize(transcript);
  const actionCompact = compactText.slice(-actionConsumed);
  const withoutAction = spaced.replace(new RegExp(`${escapeRegExp(actionCompact)}\\s*$`), "").trim();
  const first = withoutAction.split(/\s+/).filter(Boolean)[0] || "";
  if (first && first.length <= 8) return compact(first);
  return remainder.slice(0, Math.min(4, remainder.length));
}

function stripFiller(value: string): string {
  return value.replace(/(으로|에서|이요|요|좀)+$/g, "");
}

function hasBatchim(word: string): boolean {
  const syllable = Array.from(compact(word)).pop() || "";
  const code = syllable.charCodeAt(0);
  if (code < 0xac00 || code > 0xd7a3) return false;
  return (code - 0xac00) % 28 !== 0;
}

function topicParticle(word: string): string {
  return hasBatchim(word) ? "은" : "는";
}

function objectParticle(word: string): string {
  return hasBatchim(word) ? "을" : "를";
}

function subjectParticle(word: string): string {
  return hasBatchim(word) ? "이" : "가";
}

function normalize(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[.,!?~…·ㆍ"'“”]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function compact(text: string): string {
  return normalize(text).replace(/\s+/g, "");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function decomposeHangul(text: string): string {
  let out = "";
  for (const ch of compact(text)) {
    const code = ch.charCodeAt(0);
    if (code < 0xac00 || code > 0xd7a3) {
      out += ch;
      continue;
    }
    const syllable = code - 0xac00;
    out += CHO[Math.floor(syllable / 588)];
    out += JUNG[Math.floor((syllable % 588) / 28)];
    out += JONG[syllable % 28];
  }
  return out;
}

export function jamoSimilarity(left: string, right: string): number {
  return pronunciationSimilarity(left, right);
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}
