import type { Staff, StaffType } from "../types";
import {
  HOPPER_HOURLY_RATE,
  HOPPER_HIGH_HOURLY_RATE,
  HOPPER_TIER_START_DATE,
  normalizeHopperTcRateHistory,
  type HopperTcRate,
  type HopperTcRateChange,
} from "./dispatchPricing";

export type HopperStaffRef = Pick<
  Staff,
  "id" | "name" | "type" | "previousNames" | "hopperTcRateHistory"
>;

export type HopperDispatchRef = {
  staffId?: string;
  staffName?: string;
  date?: string;
  systemType?: string;
};

function trimName(value: string | undefined): string {
  return (value || "").trim();
}

function staffNamesOf(staff: HopperStaffRef): string[] {
  const names = [trimName(staff.name)];
  for (const previous of staff.previousNames || []) {
    const trimmed = trimName(previous);
    if (trimmed) names.push(trimmed);
  }
  return names.filter(Boolean);
}

/**
 * 파견 기록을 직원 문서에 붙인다.
 * staffId 가 있으면 그 문서만 쓰고, 없으면 현재 이름·이전 이름이 하나일 때만 그 문서를 쓴다.
 * 같은 이름이 여러 직원이면 단가를 추측하지 않는다.
 */
export function resolveStaffForDispatch(
  record: HopperDispatchRef,
  staffList: HopperStaffRef[],
): HopperStaffRef | null {
  const staffId = trimName(record.staffId);
  if (staffId) {
    const byId = staffList.find((staff) => staff.id === staffId);
    if (byId) return byId;
  }

  const recordName = trimName(record.staffName);
  if (!recordName) return null;

  const matches = staffList.filter((staff) =>
    staffNamesOf(staff).includes(recordName),
  );
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    const hoppers = matches.filter((staff) => staff.type === "HOPPER");
    if (hoppers.length === 1) return hoppers[0];
  }
  return null;
}

export function staffNameIsUnique(
  staff: HopperStaffRef,
  staffList: HopperStaffRef[],
): boolean {
  const names = new Set(staffNamesOf(staff));
  const owners = staffList.filter((other) =>
    staffNamesOf(other).some((name) => names.has(name)),
  );
  return owners.length === 1;
}

export function currentHopperTcRate(
  staff: Pick<Staff, "type" | "hopperTcRateHistory"> | null | undefined,
  date: string = "9999-12-31",
): HopperTcRate {
  if (!staff || staff.type !== "HOPPER") return HOPPER_HOURLY_RATE;
  const history = normalizeHopperTcRateHistory(staff.hopperTcRateHistory);
  let rate: HopperTcRate = HOPPER_HOURLY_RATE;
  for (const change of history) {
    if (change.effectiveDate <= date) rate = change.rate;
  }
  return rate;
}

export function showsHopperHighRateMark(
  staff: Pick<Staff, "type" | "hopperTcRateHistory"> | null | undefined,
): boolean {
  return currentHopperTcRate(staff) === HOPPER_HIGH_HOURLY_RATE;
}

export function defaultHopperTierEffectiveDate(
  history: HopperTcRateChange[] | undefined,
  selectedDate: string | undefined,
): string {
  const normalized = normalizeHopperTcRateHistory(history);
  if (normalized.length === 0) return HOPPER_TIER_START_DATE;
  if (selectedDate && selectedDate >= HOPPER_TIER_START_DATE) return selectedDate;
  return HOPPER_TIER_START_DATE;
}

export function nextHopperTcRateHistory(input: {
  currentHistory: HopperTcRateChange[] | undefined;
  nextRate: HopperTcRate;
  effectiveDate: string;
}): HopperTcRateChange[] {
  const effectiveDate =
    input.effectiveDate < HOPPER_TIER_START_DATE
      ? HOPPER_TIER_START_DATE
      : input.effectiveDate;
  const current = normalizeHopperTcRateHistory(input.currentHistory);
  const currentRate = currentHopperTcRate(
    { type: "HOPPER", hopperTcRateHistory: current },
    effectiveDate,
  );
  if (current.length === 0 && input.nextRate === HOPPER_HOURLY_RATE) {
    return [];
  }
  if (currentRate === input.nextRate && current.length > 0) {
    const last = current[current.length - 1];
    if (last.rate === input.nextRate && last.effectiveDate === effectiveDate) {
      return current;
    }
  }
  if (currentRate === input.nextRate && current.length === 0) {
    return [];
  }
  return [...current, { rate: input.nextRate, effectiveDate }];
}

export function hopperHistoryForRecord(
  record: HopperDispatchRef,
  staffList: HopperStaffRef[],
): HopperTcRateChange[] | undefined {
  if (record.systemType && record.systemType !== "HOPPER") return undefined;
  const staff = resolveStaffForDispatch(record, staffList);
  if (!staff || staff.type !== "HOPPER") return undefined;
  return normalizeHopperTcRateHistory(staff.hopperTcRateHistory);
}

export function resolvedStaffIdForRecord(
  record: HopperDispatchRef,
  staffList: HopperStaffRef[],
): string | undefined {
  const staff = resolveStaffForDispatch(record, staffList);
  return staff?.id;
}

/**
 * 이미 받은 수금액을 청구액과 따로 고정한다.
 * 전액 수금인데 collectedAmount 가 없으면, 단가가 오른 뒤에도 예전 청구액이
 * 전액 수금으로 읽히지 않게 기존 청구액을 수금액으로 남긴다.
 */
export function preserveCollectedAmountPatch(record: {
  paymentMethod?: string;
  collectedAmount?: number;
  collectionHistory?: Array<{ amount?: number }>;
  totalAmount?: number;
}): { collectedAmount: number } | null {
  const history = Array.isArray(record.collectionHistory)
    ? record.collectionHistory
    : [];
  const hasHistory = history.length > 0;
  const isCollectedMethod =
    record.paymentMethod === "CASH" || record.paymentMethod === "TRANSFER";

  if (!isCollectedMethod && !hasHistory && !(record.collectedAmount && record.collectedAmount > 0)) {
    return null;
  }
  if (record.collectedAmount !== undefined) return null;

  if (hasHistory) {
    const collected = history.reduce((sum, entry) => sum + (entry.amount || 0), 0);
    return { collectedAmount: collected };
  }
  if (isCollectedMethod) {
    return { collectedAmount: record.totalAmount || 0 };
  }
  return null;
}

export function isHopperStaffType(type: StaffType | string | undefined): boolean {
  return type === "HOPPER";
}
