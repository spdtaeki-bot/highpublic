/**
 * 음성 비교 전에 표준 발음으로 맞춘다.
 * 연음, ㅎ 탈락, 경음화, 비음화, 유음화, 모음 합침, 받침 대표음을 적용한다.
 */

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

const VOWEL_FOLD: Record<string, string> = {
  ㅢ: "ㅣ",
  ㅔ: "ㅐ",
  ㅚ: "ㅙ",
  ㅞ: "ㅙ",
};

const TENSE: Record<string, string> = {
  ㄱ: "ㄲ",
  ㄷ: "ㄸ",
  ㅂ: "ㅃ",
  ㅅ: "ㅆ",
  ㅈ: "ㅉ",
};

interface Syl {
  cho: string;
  jung: string;
  jong: string;
}

function coda(jong: string): string {
  if (!jong) return "";
  if ("ㄱㄲㅋㄳㄺ".includes(jong)) return "ㄱ";
  if ("ㄷㅅㅆㅈㅊㅌㅎ".includes(jong)) return "ㄷ";
  if ("ㅂㅍㅄㄿ".includes(jong)) return "ㅂ";
  if ("ㄴㄵㄶ".includes(jong)) return "ㄴ";
  if ("ㄹㄼㄽㄾㅀ".includes(jong)) return "ㄹ";
  if ("ㅁㄻ".includes(jong)) return "ㅁ";
  if (jong === "ㅇ") return "ㅇ";
  return jong;
}

function aspirate(jong: string): string | null {
  if ("ㄱㄲㅋㄳㄺ".includes(jong)) return "ㅋ";
  if ("ㄷㅅㅆㅈㅊㅌㅎ".includes(jong)) return "ㅌ";
  if ("ㅂㅍㅄㄿ".includes(jong)) return "ㅍ";
  return null;
}

function parseSyllables(text: string): Syl[] {
  const syls: Syl[] = [];
  for (const ch of text.normalize("NFKC")) {
    const code = ch.charCodeAt(0);
    if (code < 0xac00 || code > 0xd7a3) continue;
    const syllable = code - 0xac00;
    const cho = CHO[Math.floor(syllable / 588)] || "ㅇ";
    const jung = JUNG[Math.floor((syllable % 588) / 28)] || "ㅏ";
    const jong = JONG[syllable % 28] || "";
    syls.push({ cho, jung: VOWEL_FOLD[jung] || jung, jong });
  }
  return syls;
}

function applyPhonology(syls: Syl[]): Syl[] {
  const out = syls.map((syl) => ({ ...syl }));
  for (let i = 0; i < out.length; i++) {
    const cur = out[i];
    const prev = i > 0 ? out[i - 1] : null;
    if (!prev) continue;
    if (cur.cho === "ㅎ" && prev.jong) {
      const asp = aspirate(prev.jong);
      if (asp) {
        cur.cho = asp;
        prev.jong = "";
      } else {
        cur.cho = "ㅇ";
      }
    }
    if (cur.cho === "ㅇ" && prev.jong) {
      if (prev.jong === "ㅎ") {
        prev.jong = "";
      } else if (prev.jong.length === 1) {
        cur.cho = prev.jong;
        prev.jong = "";
      }
    } else if (prev.jong === "ㅎ" && cur.cho !== "ㅇ") {
      const asp = TENSE[cur.cho] ? ({ ㄱ: "ㅋ", ㄷ: "ㅌ", ㅂ: "ㅍ", ㅈ: "ㅊ" } as Record<string, string>)[cur.cho] : undefined;
      if (cur.cho === "ㄱ" || cur.cho === "ㄷ" || cur.cho === "ㅂ" || cur.cho === "ㅈ") {
        cur.cho = { ㄱ: "ㅋ", ㄷ: "ㅌ", ㅂ: "ㅍ", ㅈ: "ㅊ" }[cur.cho] || cur.cho;
      } else if (asp) {
        cur.cho = asp;
      }
      prev.jong = "";
    }
  }

  for (let i = 0; i < out.length - 1; i++) {
    const cur = out[i];
    const next = out[i + 1];
    if (!cur.jong) continue;
    const place = coda(cur.jong);
    if ((place === "ㄴ" && next.cho === "ㄹ") || (place === "ㄹ" && next.cho === "ㄴ")) {
      cur.jong = "ㄹ";
      next.cho = "ㄹ";
      continue;
    }
    if (next.cho === "ㄴ" || next.cho === "ㅁ") {
      if (place === "ㄱ") cur.jong = "ㅇ";
      else if (place === "ㄷ") cur.jong = "ㄴ";
      else if (place === "ㅂ") cur.jong = "ㅁ";
      else cur.jong = place;
      continue;
    }
    if (place === "ㄱ" || place === "ㄷ" || place === "ㅂ") {
      const tense = TENSE[next.cho];
      if (tense) next.cho = tense;
    }
    cur.jong = place;
  }
  const last = out[out.length - 1];
  if (last) last.jong = coda(last.jong);
  return out;
}

export function pronounceKey(text: string): string {
  return applyPhonology(parseSyllables(text))
    .map((syl) => `${syl.cho}${syl.jung}${syl.jong}`)
    .join("");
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

export function pronunciationDistance(left: string, right: string): number {
  return levenshtein(pronounceKey(left), pronounceKey(right));
}

export function pronunciationSimilarity(left: string, right: string): number {
  const a = pronounceKey(left);
  const b = pronounceKey(right);
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  return 1 - levenshtein(a, b) / maxLen;
}
