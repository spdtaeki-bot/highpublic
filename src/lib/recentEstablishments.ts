import type { ActiveChoice, BouncedRecord, DispatchRecord } from "../types";
import { businessMinutes } from "./voiceTime";

/** 오늘 초이스, 진행, 튕김이 있었던 가게를 마지막으로 쓴 순서대로 돌려준다. */
export function recentEstablishments(input: {
  date: string;
  records: DispatchRecord[];
  bouncedRecords: BouncedRecord[];
  activeChoices: Record<string, ActiveChoice>;
}): string[] {
  const lastUsed = new Map<string, number>();
  const use = (name: string | undefined, minutes: number) => {
    const shop = name?.trim();
    if (!shop || Number.isNaN(minutes)) return;
    lastUsed.set(shop, Math.max(lastUsed.get(shop) ?? -Infinity, minutes));
  };

  for (const record of input.records) {
    if (record.date === input.date) {
      use(record.establishmentName, minutesOfDate(record.startTime));
    }
  }
  for (const record of input.bouncedRecords) {
    if (record.date === input.date) {
      use(record.establishmentName, minutesOfClock(record.time));
    }
  }
  for (const choice of Object.values(input.activeChoices)) {
    use(choice.establishmentName, minutesOfClock(choice.choiceTime));
  }

  return Array.from(lastUsed)
    .sort(([nameA, a], [nameB, b]) => b - a || nameA.localeCompare(nameB, "ko"))
    .map(([name]) => name);
}

/** 오늘 쓴 가게를 앞에 두고 나머지는 원래 순서를 지킨다. 검색어가 있으면 이름에 든 것만 남긴다. */
export function pickEstablishments(
  names: string[],
  recent: string[],
  query = "",
): { recent: string[]; others: string[] } {
  const term = query.trim().toLowerCase();
  const matches = (name: string) => !term || name.toLowerCase().includes(term);
  const seen = new Set(recent);
  const others: string[] = [];
  for (const raw of names) {
    const name = raw?.trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    if (matches(name)) others.push(name);
  }
  return { recent: recent.filter(matches), others };
}

function minutesOfClock(time: string | undefined): number {
  return time && /^\d{1,2}:\d{2}$/.test(time) ? businessMinutes(time) : NaN;
}

function minutesOfDate(value: any): number {
  if (!value) return NaN;
  const date: Date = value.toDate ? value.toDate() : new Date(value);
  if (Number.isNaN(date.getTime())) return NaN;
  return businessMinutes(`${date.getHours()}:${date.getMinutes()}`);
}
