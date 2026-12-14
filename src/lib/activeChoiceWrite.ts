import { FieldPath } from "firebase/firestore";
import type { ActiveChoice } from "../types";

export interface ActiveChoiceFieldWrite {
  path: FieldPath;
  value: unknown;
}

/**
 * activeChoices 맵 전체를 덮어쓰지 않고, 이름 하나당 필드 하나씩만 갱신한다.
 * 이름에 '.' 이 있어도 한 칸의 키로 남기도록 FieldPath 조각을 쓴다.
 * 같은 이름이 여러 번이면 마지막 값이 남는다.
 */
export function buildActiveChoiceFieldWrites(
  entries: ReadonlyArray<{ name: string; value: unknown }>,
): ActiveChoiceFieldWrite[] {
  const byName = new Map<string, unknown>();
  for (const entry of entries) {
    byName.set(entry.name, entry.value);
  }
  return Array.from(byName, ([name, value]) => ({
    path: new FieldPath("activeChoices", name),
    value,
  }));
}

export function applyChoiceUpsert(
  current: Record<string, ActiveChoice>,
  names: readonly string[],
  value: ActiveChoice,
): Record<string, ActiveChoice> {
  const next = { ...current };
  for (const name of names) next[name] = value;
  return next;
}

export function applyChoiceRemoval(
  current: Record<string, ActiveChoice>,
  keys: readonly string[],
): Record<string, ActiveChoice> {
  const next = { ...current };
  for (const key of keys) delete next[key];
  return next;
}

/** 낙관적 변경에 실패한 키만 클릭 직전 값으로 되돌린다. 다른 키는 그대로 둔다. */
export function restoreChoiceKeys(
  current: Record<string, ActiveChoice>,
  previous: Record<string, ActiveChoice>,
  keys: readonly string[],
): Record<string, ActiveChoice> {
  const next = { ...current };
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(previous, key)) {
      next[key] = previous[key];
    } else {
      delete next[key];
    }
  }
  return next;
}

export function isMissingDocumentError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  return code === "not-found" || code === "firestore/not-found";
}
