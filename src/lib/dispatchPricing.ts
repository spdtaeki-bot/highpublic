import {
  SYSTEM_RATES,
  type HopperTcRate,
  type HopperTcRateChange,
  type SystemType,
} from "../types";

/**
 * 커피(TABLE) 새 단가·사무실 수수료가 적용되는 첫 영업일.
 * 이 날짜보다 앞선 TABLE 기록은 기존 계산을 그대로 쓴다.
 * HOPPER 단가는 HOPPER_NEW_RULE_START_DATE 로 따로 가른다.
 * PUBLIC 단가·출근비는 PUBLIC_NEW_RULE_START_DATE 로 따로 가른다.
 */
export const TABLE_NEW_RULE_START_DATE = "2026-12-07";

/** 2026-12-06까지 커피 정타임 단가. 새 규칙 날짜에는 쓰지 않는다. */
export const LEGACY_TABLE_HOURLY_RATE = 50000;

/**
 * 하퍼(HOPPER) 새 TC 단가가 적용되는 첫 영업일.
 * 이 날짜보다 앞선 HOPPER 기록은 청구 10만·지급 9만(단위 수수료 1만)을 그대로 쓴다.
 */
export const HOPPER_NEW_RULE_START_DATE = "2026-12-21";

/** 2026-12-20까지 하퍼 정타임 청구 단가. 새 규칙 날짜에는 쓰지 않는다. */
export const LEGACY_HOPPER_HOURLY_RATE = 100000;

/** 2026-12-21부터 하퍼 정타임 청구 단가. 반타임은 이 금액의 절반이다. */
export const HOPPER_HOURLY_RATE = 110000;

/**
 * 하퍼 직원별 12만 단가를 고를 수 있는 첫 영업일.
 * 이 날짜보다 앞선 하퍼 기록은 직원 설정과 관계없이 기존 날짜 단가를 쓴다.
 */
export const HOPPER_TIER_START_DATE = "2026-12-28";

/** 지정된 하퍼 직원의 정타임 청구 단가. 반타임은 이 금액의 절반이다. */
export const HOPPER_HIGH_HOURLY_RATE = 120000;

export type { HopperTcRate, HopperTcRateChange };

/**
 * 퍼블릭(PUBLIC) 새 TC·출근비·운영비가 적용되는 첫 영업일.
 * 이 날짜보다 앞선 PUBLIC 기록은 청구 8만·지급 7만(단위 수수료 1만)을 그대로 쓰고,
 * 직속 최종입금도 지급액 그대로다.
 */
export const PUBLIC_NEW_RULE_START_DATE = "2026-12-21";

/** 2026-12-20까지 퍼블릭 정타임 청구 단가. 새 규칙 날짜에는 쓰지 않는다. */
export const LEGACY_PUBLIC_HOURLY_RATE = 80000;

/** 2026-12-21부터 퍼블릭 정타임 청구 단가. 반타임은 이 금액의 절반이다. */
export const PUBLIC_HOURLY_RATE = 90000;

/** 퍼블릭 단위 수수료. 반타임도 기존처럼 1단위로 센다. */
export const PUBLIC_UNIT_COMMISSION = 10000;

/** 2026-12-21부터 직속 퍼블릭 출근비. 하루에 한 번만 뺀다. */
export const PUBLIC_ATTENDANCE_FEE = 20000;

/** 2026-12-21부터 퍼블릭 운영비. 직속·위탁 모두 0원이다. */
export const PUBLIC_OPERATING_FEE = 0;

/** 직속 하퍼 출근비. 날짜와 관계없이 지급액에서 뺀다. */
export const HOPPER_DIRECT_ATTENDANCE_FEE = 20000;

/** 위탁 최종입금에서 수금액 기준으로 빼는 기존 금액. 운영비 1만 + 출근비 2만. */
export const DELEGATED_OFFICE_DEDUCTION = 30000;

export const TABLE_FULL_TIME_PRICE = 60000;
export const TABLE_HALF_TIME_PRICE = 30000;
/** 출근비. 그날 커피 기록이 하나라도 있으면 하루에 한 번만 뺀다. */
export const TABLE_ATTENDANCE_FEE = 10000;

/**
 * 반타임 개수별 사무실 수수료. 배열 인덱스가 개수다.
 * 6개를 넘는 개수는 마지막 금액에 TABLE_HALF_TIME_EXTRA_STEP 을 개수만큼 더한다.
 */
export const TABLE_HALF_TIME_COMMISSION_BY_COUNT = [
  0,
  10000,
  15000,
  20000,
  30000,
  35000,
  40000,
] as const;

/** 반타임 7개부터 1개당 추가 수수료. 임시 규칙이라 이 상수만 바꾸면 된다. */
export const TABLE_HALF_TIME_EXTRA_STEP = 5000;

const LEGACY_FULL_HOUR_COMMISSION = 10000;
const LEGACY_PUBLIC_HOPPER_UNIT_COMMISSION = PUBLIC_UNIT_COMMISSION;

export type DispatchPricingRecord = {
  id?: string;
  staffName: string;
  date: string;
  systemType: SystemType;
  startTime: unknown;
  endTime: unknown;
  isBanti?: boolean;
  isNoBanti?: boolean;
  isRoundUp?: boolean;
  isRoundDownHalf?: boolean;
  isRoundDownFull?: boolean;
  extraFullUnits?: number;
  tip?: number;
  durationHours?: number;
  commission?: number;
  totalAmount?: number;
  staffPayment?: number;
  staffId?: string;
  hopperTcRateHistory?: HopperTcRateChange[];
};

export type DispatchMoney = {
  durationHours: number;
  totalAmount: number;
  commission: number;
  staffPayment: number;
  tip: number;
  date: string;
  startTime: Date;
  endTime: Date;
};

export function usesNewTablePricing(
  date: string | undefined,
  systemType: SystemType | undefined,
): boolean {
  return (
    systemType === "TABLE" &&
    typeof date === "string" &&
    date >= TABLE_NEW_RULE_START_DATE
  );
}

export function usesNewHopperPricing(
  date: string | undefined,
  systemType: SystemType | undefined,
): boolean {
  return (
    systemType === "HOPPER" &&
    typeof date === "string" &&
    date >= HOPPER_NEW_RULE_START_DATE
  );
}

export function isHopperTcRate(value: unknown): value is HopperTcRate {
  return value === HOPPER_HOURLY_RATE || value === HOPPER_HIGH_HOURLY_RATE;
}

export function normalizeHopperTcRateHistory(
  value: unknown,
): HopperTcRateChange[] {
  if (!Array.isArray(value)) return [];
  const changes: HopperTcRateChange[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const rate = (entry as { rate?: unknown }).rate;
    const effectiveDate = (entry as { effectiveDate?: unknown }).effectiveDate;
    if (!isHopperTcRate(rate)) continue;
    if (typeof effectiveDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)) {
      continue;
    }
    changes.push({
      rate,
      effectiveDate:
        effectiveDate < HOPPER_TIER_START_DATE
          ? HOPPER_TIER_START_DATE
          : effectiveDate,
    });
  }
  return changes.sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate));
}

/** 해당 영업일에 적용되는 직원별 하퍼 단가. 이력이 없으면 110000. */
export function resolveHopperTierRate(
  date: string | undefined,
  history: unknown,
): HopperTcRate {
  if (typeof date !== "string" || date < HOPPER_TIER_START_DATE) {
    return HOPPER_HOURLY_RATE;
  }
  let rate: HopperTcRate = HOPPER_HOURLY_RATE;
  for (const change of normalizeHopperTcRateHistory(history)) {
    if (change.effectiveDate <= date) rate = change.rate;
  }
  return rate;
}

/** 하퍼 청구 단가. 반타임(0.5T)은 별도 상수가 아니라 이 단가에 시간을 곱한다. */
export function hopperHourlyRate(
  date: string | undefined,
  history?: unknown,
): number {
  if (!usesNewHopperPricing(date, "HOPPER")) {
    return LEGACY_HOPPER_HOURLY_RATE;
  }
  return resolveHopperTierRate(date, history);
}

export function usesNewPublicPricing(
  date: string | undefined,
  systemType: SystemType | undefined,
): boolean {
  return (
    systemType === "PUBLIC" &&
    typeof date === "string" &&
    date >= PUBLIC_NEW_RULE_START_DATE
  );
}

/** 퍼블릭 청구 단가. 반타임(0.5T)은 별도 상수가 아니라 이 단가에 시간을 곱한다. */
export function publicHourlyRate(date: string | undefined): number {
  return usesNewPublicPricing(date, "PUBLIC")
    ? PUBLIC_HOURLY_RATE
    : LEGACY_PUBLIC_HOURLY_RATE;
}

export type SettlementStaffKind = "HOPPER" | "PUBLIC" | "COFFEE";

/**
 * 정산 최종입금금액.
 * 직속 하퍼는 지급액 − 출근비 2만.
 * 직속 퍼블릭은 2026-12-21부터 지급액 − 출근비 2만 − 운영비 0원이고, 그 전은 지급액 그대로다.
 * 직속 커피는 지급액 그대로다.
 * 위탁은 수금액 − 3만(운영비 1만 + 출근비 2만) + 팁이다.
 * 퍼블릭 위탁은 2026-12-21부터 수금액 − 출근비 2만 − 운영비 0원 + 팁이다.
 */
export function calculateExpectedDeposit(input: {
  date: string | undefined;
  isDirect: boolean;
  staffType: SettlementStaffKind;
  totalStaffPayment: number;
  totalCollection: number;
  totalTip: number;
}): number {
  const {
    date,
    isDirect,
    staffType,
    totalStaffPayment,
    totalCollection,
    totalTip,
  } = input;

  if (isDirect) {
    if (!(totalStaffPayment > 0)) return 0;
    if (staffType === "HOPPER") {
      return totalStaffPayment - HOPPER_DIRECT_ATTENDANCE_FEE;
    }
    if (usesNewPublicPricing(date, staffType === "PUBLIC" ? "PUBLIC" : undefined)) {
      return totalStaffPayment - PUBLIC_ATTENDANCE_FEE - PUBLIC_OPERATING_FEE;
    }
    return totalStaffPayment;
  }

  if (!(totalCollection > 0)) return 0;
  if (usesNewPublicPricing(date, staffType === "PUBLIC" ? "PUBLIC" : undefined)) {
    return totalCollection - (PUBLIC_ATTENDANCE_FEE + PUBLIC_OPERATING_FEE) + totalTip;
  }
  return totalCollection - DELEGATED_OFFICE_DEDUCTION + totalTip;
}

export function tableFullTimeCommission(fullCount: number): number {
  if (fullCount <= 0) return 0;
  if (fullCount === 1) return 20000;
  if (fullCount === 2) return 25000;
  return fullCount * 10000;
}

export function tableHalfTimeCommission(halfCount: number): number {
  if (halfCount <= 0) return 0;
  const table = TABLE_HALF_TIME_COMMISSION_BY_COUNT;
  if (halfCount < table.length) return table[halfCount];
  const lastCoveredCount = table.length - 1;
  return (
    table[lastCoveredCount] +
    TABLE_HALF_TIME_EXTRA_STEP * (halfCount - lastCoveredCount)
  );
}

export function tableOfficeTake(
  fullCount: number,
  halfCount: number,
  worked: boolean,
): number {
  if (!worked) return 0;
  return (
    TABLE_ATTENDANCE_FEE +
    tableFullTimeCommission(fullCount) +
    tableHalfTimeCommission(halfCount)
  );
}

export function dispatchMoneyChanged(
  stored: {
    durationHours?: number;
    totalAmount?: number;
    commission?: number;
    staffPayment?: number;
  },
  next: DispatchMoney,
): boolean {
  return (
    Math.abs(next.durationHours - (stored.durationHours || 0)) > 0.01 ||
    next.totalAmount !== stored.totalAmount ||
    next.commission !== stored.commission ||
    next.staffPayment !== stored.staffPayment
  );
}

type ResolvedDuration = {
  start: Date;
  end: Date;
  fullHours: number;
  extraHours: number;
  isFullHourEquivalent: boolean;
  extraFullUnits: number;
  effectiveHours: number;
  currentRecordUnits: number;
};

function toDate(value: unknown): Date {
  if (value instanceof Date) return value;
  if (
    value &&
    typeof value === "object" &&
    "toDate" in value &&
    typeof (value as { toDate: () => Date }).toDate === "function"
  ) {
    return (value as { toDate: () => Date }).toDate();
  }
  return new Date(value as string | number);
}

function resolveDuration(data: DispatchPricingRecord): ResolvedDuration {
  const start = toDate(data.startTime);
  const end = toDate(data.endTime);
  const durationMs = end.getTime() - start.getTime();
  const durationMinutes = Math.max(0, Math.floor(durationMs / 60000));
  const fullHours = Math.floor(durationMinutes / 60);
  const leftoverMinutes = durationMinutes % 60;

  let extraHours = 0;
  let isFullHourEquivalent = false;

  if (data.isRoundUp) {
    if (leftoverMinutes > 0) {
      extraHours = 1.0;
      isFullHourEquivalent = true;
    } else {
      extraHours = 0.0;
    }
  } else if (data.isRoundDownFull) {
    extraHours = -1.0;
  } else if (data.isRoundDownHalf) {
    extraHours = -0.5;
  } else if (data.isBanti) {
    extraHours = 0.5;
  } else if (data.isNoBanti) {
    extraHours = 0.0;
  } else if (leftoverMinutes >= 40) {
    extraHours = 1.0;
    isFullHourEquivalent = true;
  } else if (leftoverMinutes >= 20 && leftoverMinutes <= 34) {
    extraHours = 0.5;
  } else {
    extraHours = 0.0;
  }

  const extraFullUnits = Number(data.extraFullUnits || 0);
  const effectiveHours = fullHours + extraHours + extraFullUnits;
  const currentRecordUnits = fullHours + (extraHours > 0 ? 1 : 0) + extraFullUnits;

  return {
    start,
    end,
    fullHours,
    extraHours,
    isFullHourEquivalent,
    extraFullUnits,
    effectiveHours,
    currentRecordUnits,
  };
}

function billableUnits(effectiveHours: number): { full: number; half: number } {
  if (!(effectiveHours > 0)) return { full: 0, half: 0 };
  const full = Math.floor(effectiveHours + 1e-9);
  const fraction = effectiveHours - full;
  return { full, half: fraction > 1e-9 ? 1 : 0 };
}

function countsAsWorked(
  start: Date,
  end: Date,
  units: { full: number; half: number },
): boolean {
  if (units.full + units.half > 0) return true;
  // 시작=종료인 진행중 기록은 아직 근무로 치지 않는다.
  // 종료된 기록은 청구 시간이 0이어도 출근으로 본다.
  return start.getTime() !== end.getTime();
}

function legacyRecordHasBanti(record: DispatchPricingRecord): boolean {
  // 저장된 durationHours 가 없으면 기존 식과 같이 NaN 으로 반타임 1건이 된다.
  return ((record.durationHours as number) % 1) !== 0;
}

function withTip(data: DispatchPricingRecord, totalAmount: number, commission: number, duration: ResolvedDuration): DispatchMoney {
  const tip = Number(data.tip || 0);
  return {
    durationHours: duration.effectiveHours,
    totalAmount,
    commission,
    staffPayment: totalAmount - commission + tip,
    tip,
    date: data.date,
    startTime: duration.start,
    endTime: duration.end,
  };
}

/**
 * 2026-12-06까지 쓰던 금액 계산. 반타임 수수료는 같은 날 기존 기록의
 * 저장된 commission 을 보고 차액만 이 기록에 넣는다.
 */
export function calculateLegacyDispatchMoney(
  data: DispatchPricingRecord,
  existingRecords: DispatchPricingRecord[],
): DispatchMoney {
  const duration = resolveDuration(data);
  let totalAmount = 0;
  let commission = 0;

  if (data.systemType === "TABLE") {
    totalAmount = duration.effectiveHours * LEGACY_TABLE_HOURLY_RATE;
    const effectiveFullHours =
      duration.fullHours +
      (duration.isFullHourEquivalent ? 1 : 0) +
      duration.extraFullUnits;
    const fullHoursCommission = effectiveFullHours * LEGACY_FULL_HOUR_COMMISSION;

    const sortedExisting = [...existingRecords].sort((a, b) => {
      const aStart = toDate(a.startTime).getTime();
      const bStart = toDate(b.startTime).getTime();
      return aStart - bStart;
    });
    const sameDay = sortedExisting.filter(
      (record) => record.staffName === data.staffName && record.date === data.date,
    );
    const previousBantis = sameDay.reduce(
      (sum, record) => sum + (legacyRecordHasBanti(record) ? 1 : 0),
      0,
    );
    const currentBantiCount = duration.effectiveHours % 1 !== 0 ? 1 : 0;
    const totalBantisToday = previousBantis + currentBantiCount;

    let bantiCommission = 0;
    if (currentBantiCount > 0) {
      const targetBantiProfit = 10000 + (totalBantisToday - 1) * 5000;
      const previousBantiProfit = sameDay.reduce((sum, record) => {
        const prevFullHours = Math.floor(record.durationHours || 0);
        const prevCommission = record.commission || 0;
        return sum + (prevCommission - prevFullHours * 10000);
      }, 0);
      bantiCommission = targetBantiProfit - previousBantiProfit;
    }
    commission = fullHoursCommission + bantiCommission;
  } else {
    const rate =
      data.systemType === "HOPPER"
        ? hopperHourlyRate(data.date, data.hopperTcRateHistory)
        : data.systemType === "PUBLIC"
          ? publicHourlyRate(data.date)
          : SYSTEM_RATES[data.systemType];
    totalAmount = duration.effectiveHours * rate;
    commission = duration.currentRecordUnits * LEGACY_PUBLIC_HOPPER_UNIT_COMMISSION;
  }

  return withTip(data, totalAmount, commission, duration);
}

function priceNewTableRecords(records: DispatchPricingRecord[]): DispatchMoney[] {
  const resolved = records.map((record) => ({
    record,
    duration: resolveDuration(record),
  }));
  const order = resolved
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const time = a.item.duration.start.getTime() - b.item.duration.start.getTime();
      if (time !== 0) return time;
      return String(a.item.record.id || "").localeCompare(String(b.item.record.id || ""));
    });

  let full = 0;
  let half = 0;
  let seenWorked = false;
  let previousOffice = 0;
  const moneyByIndex: DispatchMoney[] = new Array(records.length);

  for (const { item, index } of order) {
    const units = billableUnits(item.duration.effectiveHours);
    full += units.full;
    half += units.half;
    seenWorked =
      seenWorked || countsAsWorked(item.duration.start, item.duration.end, units);
    const office = tableOfficeTake(full, half, seenWorked);
    const commission = office - previousOffice;
    previousOffice = office;
    const totalAmount =
      units.full * TABLE_FULL_TIME_PRICE + units.half * TABLE_HALF_TIME_PRICE;
    moneyByIndex[index] = withTip(item.record, totalAmount, commission, item.duration);
  }

  return moneyByIndex;
}

/**
 * 한 직원·하루 기록을 시작 시각 순으로 다시 계산한다.
 * 새 커피 규칙은 저장금이 아니라 시간으로만 다시 나누고,
 * 그 외 기록은 기존 방식(앞 기록의 저장된 수수료)을 유지한다.
 */
export function repriceStaffDay(records: DispatchPricingRecord[]): DispatchMoney[] {
  const tablePositions: number[] = [];
  records.forEach((record, index) => {
    if (usesNewTablePricing(record.date, record.systemType)) {
      tablePositions.push(index);
    }
  });
  const tableMoney = priceNewTableRecords(
    tablePositions.map((index) => records[index]),
  );
  const tableMoneyByPosition = new Map<number, DispatchMoney>();
  tablePositions.forEach((position, index) => {
    tableMoneyByPosition.set(position, tableMoney[index]);
  });

  return records.map((record, index) => {
    return (
      tableMoneyByPosition.get(index) ??
      calculateLegacyDispatchMoney(record, records.slice(0, index))
    );
  });
}

function priceIncomingNewTable(
  data: DispatchPricingRecord,
  existingRecords: DispatchPricingRecord[],
): DispatchMoney {
  const incomingId = data.id || "__incoming__";
  const context = existingRecords.filter((record) => {
    if (record.id && record.id === incomingId) return false;
    if (record.staffName !== data.staffName || record.date !== data.date) return false;
    return record.systemType === "TABLE";
  });
  const day = [...context, { ...data, id: incomingId }];
  const priced = priceNewTableRecords(day);
  return priced[priced.length - 1];
}

export function calculateDispatchMoney(
  data: DispatchPricingRecord,
  existingRecords: DispatchPricingRecord[],
): DispatchMoney {
  if (usesNewTablePricing(data.date, data.systemType)) {
    return priceIncomingNewTable(data, existingRecords);
  }
  return calculateLegacyDispatchMoney(data, existingRecords);
}

export function planNewTableRebalance(
  records: DispatchPricingRecord[],
): Array<{ id: string; money: DispatchMoney }> {
  if (
    !records.some((record) => usesNewTablePricing(record.date, record.systemType))
  ) {
    return [];
  }
  const priced = repriceStaffDay(records);
  const patches: Array<{ id: string; money: DispatchMoney }> = [];
  records.forEach((record, index) => {
    if (!record.id || !usesNewTablePricing(record.date, record.systemType)) return;
    const money = priced[index];
    if (dispatchMoneyChanged(record, money)) {
      patches.push({ id: record.id, money });
    }
  });
  return patches;
}
