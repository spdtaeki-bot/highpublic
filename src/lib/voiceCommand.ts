/**
 * 운전 중 음성 문장을 '이름 + (가게) + 동작'으로 해석한다.
 * 이름과 가게는 호출자가 넘긴 목록 안에서만 고르고, 새 가게나 인원을 만들지 않는다.
 * 저장은 하지 않는다. 화면은 이 결과가 가리키는 기존 초이스/진행/튕김 함수만 호출한다.
 */

export interface VoiceRosterPerson {
  name: string;
  aliases: string[];
  inChoice: boolean;
  choiceEstablishment?: string;
  ongoingEstablishment?: string;
}

export interface VoiceContext {
  staff: VoiceRosterPerson[];
  establishments: string[];
}

export type VoiceActionKind =
  | "choice"
  | "progress"
  | "bounce-choice"
  | "bounce-ongoing"
  | "bounce-new";

export type VoiceDecision =
  | { ok: false; spoken: string }
  | {
      ok: true;
      action: VoiceActionKind;
      staffName: string;
      speechName: string;
      establishmentName: string;
      spoken: string;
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

const ACTION_FORMS: { action: "choice" | "progress" | "bounce"; forms: string[] }[] = [
  {
    action: "choice",
    forms: ["초이스요", "쵸이스요", "초이쓰", "초이즈", "쵸이스", "초이스"],
  },
  { action: "progress", forms: ["진행해요", "진행해", "진행요", "진행"] },
  {
    action: "bounce",
    forms: ["튕김요", "팅김요", "튕겼어", "튕겨", "튕김", "팅김"],
  },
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

export function speakKorean(text: string) {
  if (typeof window === "undefined" || !window.speechSynthesis || !text.trim()) return;
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "ko-KR";
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(utterance);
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

export function interpretVoiceCommand(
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

  const staffHit = matchStaff(action.remainder, context.staff);
  if (staffHit.status === "none") {
    const heard = heardName(transcript, action.consumed);
    return {
      ok: false,
      spoken: heard
        ? `${heard}${objectParticle(heard)} 찾지 못했습니다. 다시 말해 주세요`
        : "다시 말해 주세요",
    };
  }
  if (staffHit.status === "many") {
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
  const storeQuery = stripFiller(action.remainder.slice(staffHit.hit.consumed));
  const store = storeQuery
    ? matchCatalog(storeQuery, context.establishments)
    : null;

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

  if (action.action === "choice") {
    if (!spokenStore) {
      return { ok: false, spoken: "가게 이름을 말하지 않았습니다. 다시 말해 주세요" };
    }
    // 이미 초이스인 사람의 초이스 버튼은 새 초이스가 아니라 취소로 바뀐다.
    // 가게 이름이 포함된 말은 취소가 아니므로 덮어쓰거나 지우지 않는다.
    if (person.inChoice) {
      return {
        ok: false,
        spoken: `${speechName}${topicParticle(speechName)} 이미 초이스 상태입니다`,
      };
    }
    return accept("choice", person.name, speechName, spokenStore, "초이스");
  }

  if (action.action === "progress") {
    if (!person.inChoice) {
      return {
        ok: false,
        spoken: `${speechName}${topicParticle(speechName)} 초이스 상태가 아닙니다. 초이스 상태인 직원만 진행할 수 있습니다`,
      };
    }
    const establishment = spokenStore || person.choiceEstablishment?.trim() || "";
    if (!establishment) {
      return { ok: false, spoken: "가게 이름을 말하지 않았습니다. 다시 말해 주세요" };
    }
    return accept("progress", person.name, speechName, establishment, "진행");
  }

  if (person.inChoice) {
    const establishment = spokenStore || person.choiceEstablishment?.trim() || "";
    if (!establishment) {
      return { ok: false, spoken: "가게 이름을 말하지 않았습니다. 다시 말해 주세요" };
    }
    return accept("bounce-choice", person.name, speechName, establishment, "튕김");
  }

  if (person.ongoingEstablishment?.trim()) {
    return accept(
      "bounce-ongoing",
      person.name,
      speechName,
      person.ongoingEstablishment.trim(),
      "튕김",
    );
  }

  if (!spokenStore) {
    return { ok: false, spoken: "가게 이름을 말하지 않았습니다. 다시 말해 주세요" };
  }
  return accept("bounce-new", person.name, speechName, spokenStore, "튕김");
}

function accept(
  action: VoiceActionKind,
  staffName: string,
  speechName: string,
  establishmentName: string,
  label: string,
): VoiceDecision {
  return {
    ok: true,
    action,
    staffName,
    speechName,
    establishmentName,
    spoken: `${speechName}, ${establishmentName}, ${label} 완료`,
  };
}

function stripAction(compactText: string): {
  action: "choice" | "progress" | "bounce";
  remainder: string;
  consumed: number;
} | null {
  let exact: { action: "choice" | "progress" | "bounce"; consumed: number } | null = null;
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

  let best: { action: "choice" | "progress" | "bounce"; score: number; consumed: number } | null =
    null;
  let runnerUp = 0;
  for (const length of [4, 3, 2]) {
    if (compactText.length <= length) continue;
    const tail = compactText.slice(-length);
    for (const group of ACTION_FORMS) {
      for (const form of group.forms) {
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
  | { status: "one"; hit: { person: VoiceRosterPerson; speechName: string; consumed: number } }
  | { status: "many"; speechName: string }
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
    if (names.size > 1) return { status: "many", speechName: best.speechName };
    return { status: "one", hit: best };
  }

  const rival = hits.find(
    (hit) => hit.person.name !== best.person.name && best.score - hit.score < AMBIGUOUS_GAP,
  );
  if (rival && rival.score >= MATCH_THRESHOLD) {
    return { status: "many", speechName: best.speechName };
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
  const a = decomposeHangul(left);
  const b = decomposeHangul(right);
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  return 1 - levenshtein(a, b) / maxLen;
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
