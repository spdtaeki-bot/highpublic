import type { Staff } from "../types";

/** 직원별 하퍼 12만 단가가 적용될 수 있는 첫 영업일. 그 전 기록은 바꾸지 않는다. */
export const HOPPER_TC_TIER_START_DATE = "2026-12-28";

/** 기본 하퍼 정타임 청구 단가. 미설정 직원은 이 금액을 쓴다. */
export const HOPPER_TC_RATE_DEFAULT = 110000;

/** 지정 직원에게만 쓰는 하퍼 정타임 청구 단가. */
export const HOPPER_TC_RATE_HIGH = 120000;

export type HopperTcRate = typeof HOPPER_TC_RATE_DEFAULT | typeof HOPPER_TC_RATE_HIGH;

export type HopperTcRateChange = {
  rate: HopperTcRate;
  effectiveDate: string;
};

export type HopperTcStaffRef = Pick<
  Staff,
  | "id"
  | "name"
  | "previousNames"
  | "type"
  | "hopperTcRate"
  | "hopperTcRateEffectiveDate"
  | "hopperTcRateHistory"
>;

export type HopperTcDispatchRef = {
  staffId?: string;
  staffName: string;
  date: string;
  systemType?: string;
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isHopperTcRate(value: unknown): value is HopperTcRate {
  return value === HOPPER_TC_RATE_DEFAULT || value === HOPPER_TC_RATE_HIGH;
}

export function isBusinessDate(value: unknown): value is string {
  return typeof value === "string" && DATE_RE.test(value);
}

export function normalizeHopperTcRate(value: unknown): HopperTcRate {
  return value === HOPPER_TC_RATE_HIGH ? HOPPER_TC_RATE_HIGH : HOPPER_TC_RATE_DEFAULT;
}

function sortedHistory(staff: HopperTcStaffRef): HopperTcRateChange[] {
  const history = Array.isArray(staff.hopperTcRateHistory)
    ? staff.hopperTcRateHistory.filter(
        (entry) =>
          entry &&
          isHopperTcRate(entry.rate) &&
          isBusinessDate(entry.effectiveDate),
      )
    : [];
  if (
    history.length === 0 &&
    isHopperTcRate(staff.hopperTcRate) &&
    isBusinessDate(staff.hopperTcRateEffectiveDate)
  ) {
    return [
      {
        rate: staff.hopperTcRate,
        effectiveDate: staff.hopperTcRateEffectiveDate,
      },
    ];
  }
  return [...history].sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate));
}

/**
 * 해당 영업일에 이 직원에게 적용되는 하퍼 청구 단가.
 * 미설정이거나 2026-12-28 이전이면 기본 110,000이다.
 */
export function hopperTcRateOnDate(
  staff: HopperTcStaffRef | null | undefined,
  date: string | undefined,
): HopperTcRate {
  if (!staff || staff.type !== "HOPPER") return HOPPER_TC_RATE_DEFAULT;
  if (!isBusinessDate(date) || date < HOPPER_TC_TIER_START_DATE) {
    return HOPPER_TC_RATE_DEFAULT;
  }
  const history = sortedHistory(staff);
  let rate: HopperTcRate = HOPPER_TC_RATE_DEFAULT;
  for (const entry of history) {
    if (entry.effectiveDate > date) break;
    if (entry.effectiveDate < HOPPER_TC_TIER_START_DATE) continue;
    rate = entry.rate;
  }
  return rate;
}

/** 오늘(또는 지정 영업일) 기준으로 12만 단가인지. 카드 표시에 쓴다. */
export function isHighHopperTcStaff(
  staff: HopperTcStaffRef | null | undefined,
  date: string | undefined,
): boolean {
  return hopperTcRateOnDate(staff, date) === HOPPER_TC_RATE_HIGH;
}

function namesOf(staff: HopperTcStaffRef): string[] {
  const names = [staff.name, ...(staff.previousNames || [])]
    .map((name) => (name || "").trim())
    .filter(Boolean);
  return Array.from(new Set(names));
}

/**
 * 기록에 staffId가 있으면 그 직원 문서로 찾고,
 * 없으면 이름·이전 이름이 한 명에게만 맞을 때만 그 직원을 쓴다.
 * 같은 이름이 여러 명이면 단가를 추정하지 않고 기본 110,000을 유지한다.
 */
export function resolveStaffForDispatch(
  staffList: HopperTcStaffRef[],
  record: HopperTcDispatchRef,
): HopperTcStaffRef | undefined {
  if (record.staffId) {
    const byId = staffList.find((staff) => staff.id === record.staffId);
    if (byId) return byId;
  }
  const target = (record.staffName || "").trim();
  if (!target) return undefined;
  const matches = staffList.filter((staff) => namesOf(staff).includes(target));
  if (matches.length === 1) return matches[0];
  return undefined;
}

export function assignedHopperHourlyRate(
  staffList: HopperTcStaffRef[],
  record: HopperTcDispatchRef,
): HopperTcRate {
  if (record.systemType && record.systemType !== "HOPPER") {
    return HOPPER_TC_RATE_DEFAULT;
  }
  return hopperTcRateOnDate(resolveStaffForDispatch(staffList, record), record.date);
}

export function nextHopperTcRateHistory(
  staff: HopperTcStaffRef,
  rate: HopperTcRate,
  effectiveDate: string,
): {
  hopperTcRate: HopperTcRate;
  hopperTcRateEffectiveDate: string;
  hopperTcRateHistory: HopperTcRateChange[];
} {
  if (!isHopperTcRate(rate)) {
    throw new Error("하퍼 TC 단가는 110000 또는 120000만 저장할 수 있습니다.");
  }
  if (!isBusinessDate(effectiveDate)) {
    throw new Error("적용 시작일은 YYYY-MM-DD 형식이어야 합니다.");
  }
  if (effectiveDate < HOPPER_TC_TIER_START_DATE) {
    throw new Error("하퍼 TC 단가 적용 시작일은 2026-12-28부터입니다.");
  }

  const history = sortedHistory(staff).filter(
    (entry) => entry.effectiveDate !== effectiveDate,
  );
  history.push({ rate, effectiveDate });
  history.sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate));
  const latest = history[history.length - 1];
  return {
    hopperTcRate: latest.rate,
    hopperTcRateEffectiveDate: latest.effectiveDate,
    hopperTcRateHistory: history,
  };
}

export function defaultHopperTcEffectiveDate(
  staff: HopperTcStaffRef | null | undefined,
  businessDate: string,
): string {
  const hasHistory =
    !!staff &&
    (isHopperTcRate(staff.hopperTcRate) ||
      (Array.isArray(staff.hopperTcRateHistory) &&
        staff.hopperTcRateHistory.length > 0));
  if (!hasHistory) return HOPPER_TC_TIER_START_DATE;
  return businessDate >= HOPPER_TC_TIER_START_DATE
    ? businessDate
    : HOPPER_TC_TIER_START_DATE;
}

/**
 * 이미 받은 수금액을 새 청구액에 맞춰 덮어쓰지 않게 고정한다.
 * 현금·계좌로 처리됐지만 collectedAmount 가 없으면, 예전에는 청구액 전액을 받은 것으로 본다.
 */
export function collectedAmountPatchAfterHopperReprice(record: {
  paymentMethod?: string;
  collectedAmount?: number;
  collectionHistory?: Array<{ amount?: number }>;
  totalAmount?: number;
  wasUnpaid?: boolean;
}, previousTotal: number, nextTotal: number): {
  collectedAmount?: number;
  wasUnpaid?: boolean;
} {
  if (!(nextTotal > previousTotal)) return {};
  const patch: { collectedAmount?: number; wasUnpaid?: boolean } = {};
  const hasHistory =
    Array.isArray(record.collectionHistory) && record.collectionHistory.length > 0;
  const paidInFullWithoutAmount =
    record.paymentMethod &&
    record.paymentMethod !== "UNPAID" &&
    record.collectedAmount === undefined &&
    !hasHistory;
  if (paidInFullWithoutAmount) {
    patch.collectedAmount = previousTotal;
  }
  const collected = hasHistory
    ? record.collectionHistory!.reduce((sum, entry) => sum + (entry.amount || 0), 0)
    : record.collectedAmount !== undefined
      ? record.collectedAmount
      : paidInFullWithoutAmount
        ? previousTotal
        : record.paymentMethod && record.paymentMethod !== "UNPAID"
          ? previousTotal
          : 0;
  if (collected < nextTotal) patch.wasUnpaid = true;
  return patch;
}

export function highHopperTcNameSet(
  staffList: HopperTcStaffRef[],
  date: string | undefined,
): Set<string> {
  const names = new Set<string>();
  const highNames = new Map<string, number>();
  const totalNames = new Map<string, number>();
  for (const staff of staffList) {
    const name = (staff.name || "").trim();
    if (!name) continue;
    totalNames.set(name, (totalNames.get(name) || 0) + 1);
    if (isHighHopperTcStaff(staff, date)) {
      highNames.set(name, (highNames.get(name) || 0) + 1);
    }
  }
  for (const [name, highCount] of highNames) {
    if (highCount === totalNames.get(name)) names.add(name);
  }
  return names;
}
