import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateDispatchMoney,
  calculateExpectedDeposit,
  calculateLegacyDispatchMoney,
  hopperHourlyRate,
  planNewTableRebalance,
  publicHourlyRate,
  repriceStaffDay,
  tableFullTimeCommission,
  tableHalfTimeCommission,
  tableOfficeTake,
  HOPPER_HIGH_HOURLY_RATE,
  HOPPER_HOURLY_RATE,
  HOPPER_NEW_RULE_START_DATE,
  HOPPER_TIER_START_DATE,
  LEGACY_HOPPER_HOURLY_RATE,
  LEGACY_PUBLIC_HOURLY_RATE,
  PUBLIC_ATTENDANCE_FEE,
  PUBLIC_HOURLY_RATE,
  PUBLIC_NEW_RULE_START_DATE,
  PUBLIC_OPERATING_FEE,
  PUBLIC_UNIT_COMMISSION,
  TABLE_NEW_RULE_START_DATE,
  type DispatchPricingRecord,
} from "./dispatchPricing";

const NEW_DATE = TABLE_NEW_RULE_START_DATE;
const OLD_DATE = "2026-12-06";
const HOPPER_OLD_DATE = "2026-12-20";
const HOPPER_NEW_DATE = HOPPER_NEW_RULE_START_DATE;
const PUBLIC_OLD_DATE = "2026-12-20";
const PUBLIC_NEW_DATE = PUBLIC_NEW_RULE_START_DATE;

function at(day: number, hour: number, minute: number): Date {
  return new Date(2026, 11, day, hour, minute, 0, 0);
}

function record(
  partial: Partial<DispatchPricingRecord> & {
    start: Date;
    minutes: number;
    systemType?: DispatchPricingRecord["systemType"];
    date?: string;
  },
): DispatchPricingRecord {
  const { start, minutes, systemType, date, ...rest } = partial;
  return {
    id: rest.id,
    staffName: rest.staffName || "커피 한가람",
    date: date || NEW_DATE,
    systemType: systemType || "TABLE",
    startTime: start,
    endTime: new Date(start.getTime() + minutes * 60000),
    ...rest,
  };
}

function sumMoney(records: DispatchPricingRecord[]) {
  const priced = repriceStaffDay(records);
  return priced.reduce(
    (sum, money) => ({
      total: sum.total + money.totalAmount,
      office: sum.office + money.commission,
      staff: sum.staff + money.staffPayment,
    }),
    { total: 0, office: 0, staff: 0 },
  );
}

test("출근비와 정타임·반타임 수수료 표", () => {
  assert.equal(tableFullTimeCommission(0), 0);
  assert.equal(tableFullTimeCommission(1), 20000);
  assert.equal(tableFullTimeCommission(2), 25000);
  assert.equal(tableFullTimeCommission(3), 30000);
  assert.equal(tableFullTimeCommission(5), 50000);

  assert.equal(tableHalfTimeCommission(0), 0);
  assert.equal(tableHalfTimeCommission(1), 10000);
  assert.equal(tableHalfTimeCommission(2), 15000);
  assert.equal(tableHalfTimeCommission(3), 20000);
  assert.equal(tableHalfTimeCommission(4), 30000);
  assert.equal(tableHalfTimeCommission(5), 35000);
  assert.equal(tableHalfTimeCommission(6), 40000);
  assert.equal(tableHalfTimeCommission(7), 45000);
  assert.equal(tableHalfTimeCommission(8), 50000);

  assert.equal(tableOfficeTake(1, 0, true), 30000);
  assert.equal(tableOfficeTake(2, 0, true), 35000);
  assert.equal(tableOfficeTake(3, 0, true), 40000);
  assert.equal(tableOfficeTake(3, 2, true), 55000);
  assert.equal(tableOfficeTake(0, 1, true), 20000);
  assert.equal(tableOfficeTake(0, 0, false), 0);
});

test("정타임 1만: 매출 6만, 사무실 3만, 직원 3만", () => {
  const money = calculateDispatchMoney(
    record({ id: "a", start: at(7, 19, 0), minutes: 60 }),
    [],
  );
  assert.equal(money.durationHours, 1);
  assert.equal(money.totalAmount, 60000);
  assert.equal(money.commission, 30000);
  assert.equal(money.staffPayment, 30000);
});

test("정타임 2: 매출 12만, 사무실 3.5만, 직원 8.5만", () => {
  const asOneRecord = calculateDispatchMoney(
    record({ id: "two", start: at(7, 19, 0), minutes: 120 }),
    [],
  );
  assert.equal(asOneRecord.totalAmount, 120000);
  assert.equal(asOneRecord.commission, 35000);
  assert.equal(asOneRecord.staffPayment, 85000);

  const twoRecords = [
    record({ id: "a", start: at(7, 19, 0), minutes: 60 }),
    record({ id: "b", start: at(7, 21, 0), minutes: 60 }),
  ];
  assert.deepEqual(sumMoney(twoRecords), {
    total: 120000,
    office: 35000,
    staff: 85000,
  });
  const priced = repriceStaffDay(twoRecords);
  assert.deepEqual(
    priced.map((money) => money.commission),
    [30000, 5000],
  );
  assert.deepEqual(
    priced.map((money) => money.staffPayment),
    [30000, 55000],
  );
});

test("정타임 3: 매출 18만, 사무실 4만, 직원 14만", () => {
  const money = calculateDispatchMoney(
    record({ id: "three", start: at(7, 19, 0), minutes: 180 }),
    [],
  );
  assert.equal(money.totalAmount, 180000);
  assert.equal(money.commission, 40000);
  assert.equal(money.staffPayment, 140000);

  const three = [
    record({ id: "a", start: at(7, 19, 0), minutes: 60 }),
    record({ id: "b", start: at(7, 20, 30), minutes: 60 }),
    record({ id: "c", start: at(7, 22, 0), minutes: 60 }),
  ];
  assert.deepEqual(sumMoney(three), {
    total: 180000,
    office: 40000,
    staff: 140000,
  });
});

test("정타임 3 + 반2: 매출 24만, 사무실 5.5만, 직원 18.5만", () => {
  const records = [
    record({ id: "f1", start: at(7, 19, 0), minutes: 60 }),
    record({ id: "f2", start: at(7, 20, 10), minutes: 60 }),
    record({ id: "f3", start: at(7, 21, 20), minutes: 60 }),
    record({ id: "h1", start: at(7, 23, 0), minutes: 30 }),
    record({ id: "h2", start: at(8, 0, 30), minutes: 30 }),
  ];
  assert.deepEqual(sumMoney(records), {
    total: 240000,
    office: 55000,
    staff: 185000,
  });

  const halvesFirst = [
    record({ id: "h1", start: at(7, 19, 0), minutes: 30 }),
    record({ id: "h2", start: at(7, 20, 0), minutes: 30 }),
    record({ id: "f1", start: at(7, 21, 0), minutes: 180 }),
  ];
  assert.deepEqual(sumMoney(halvesFirst), {
    total: 240000,
    office: 55000,
    staff: 185000,
  });
});

test("반타임 1만: 매출 3만, 사무실 2만, 직원 1만", () => {
  const money = calculateDispatchMoney(
    record({ id: "half", start: at(7, 19, 0), minutes: 30 }),
    [],
  );
  assert.equal(money.durationHours, 0.5);
  assert.equal(money.totalAmount, 30000);
  assert.equal(money.commission, 20000);
  assert.equal(money.staffPayment, 10000);
});

test("팁은 사무실 수수료에 포함되지 않고 직원 지급액에만 더한다", () => {
  const money = calculateDispatchMoney(
    record({ id: "tip", start: at(7, 19, 0), minutes: 60, tip: 5000 }),
    [],
  );
  assert.equal(money.totalAmount, 60000);
  assert.equal(money.commission, 30000);
  assert.equal(money.staffPayment, 35000);
  assert.equal(money.tip, 5000);
});

test("먼저 저장된 정타임 앞에 기록을 끼우면 시간순으로 수수료를 다시 나눈다", () => {
  const later = record({
    id: "later",
    start: at(7, 22, 0),
    minutes: 60,
    totalAmount: 60000,
    commission: 30000,
    staffPayment: 30000,
    durationHours: 1,
  });
  const earlier = record({ id: "earlier", start: at(7, 19, 0), minutes: 60 });
  const incoming = calculateDispatchMoney(earlier, [later]);
  assert.equal(incoming.commission, 30000);
  assert.equal(incoming.staffPayment, 30000);

  const day = repriceStaffDay([earlier, later]);
  assert.deepEqual(
    day.map((money) => money.commission),
    [30000, 5000],
  );
  assert.deepEqual(sumMoney([earlier, later]), {
    total: 120000,
    office: 35000,
    staff: 85000,
  });
});

test("앞 기록을 지우면 남은 기록이 그날 정타임 1 금액으로 다시 맞춰진다", () => {
  const survivor = record({
    id: "survivor",
    start: at(7, 22, 0),
    minutes: 60,
    durationHours: 1,
    totalAmount: 60000,
    commission: 5000,
    staffPayment: 55000,
  });
  const patches = planNewTableRebalance([survivor]);
  assert.equal(patches.length, 1);
  assert.equal(patches[0].id, "survivor");
  assert.equal(patches[0].money.totalAmount, 60000);
  assert.equal(patches[0].money.commission, 30000);
  assert.equal(patches[0].money.staffPayment, 30000);
});

test("이미 맞는 뒷 기록은 다시 쓰지 않고, 틀린 기록만 고친다", () => {
  const first = record({
    id: "first",
    start: at(7, 19, 0),
    minutes: 60,
    durationHours: 1,
    totalAmount: 60000,
    commission: 30000,
    staffPayment: 30000,
  });
  const second = record({
    id: "second",
    start: at(7, 21, 0),
    minutes: 60,
    durationHours: 1,
    totalAmount: 50000,
    commission: 10000,
    staffPayment: 40000,
  });
  const patches = planNewTableRebalance([first, second]);
  assert.deepEqual(
    patches.map((patch) => patch.id),
    ["second"],
  );
  assert.equal(patches[0].money.commission, 5000);
  assert.equal(patches[0].money.totalAmount, 60000);
  assert.equal(patches[0].money.staffPayment, 55000);
});

test("진행중 기록만 있을 때는 출근비를 빼지 않고, 짧게 끝나고 시간이 없으면 출근비 1만만 뺀다", () => {
  const ongoing = calculateDispatchMoney(
    record({ id: "open", start: at(7, 19, 0), minutes: 0 }),
    [],
  );
  assert.equal(ongoing.durationHours, 0);
  assert.equal(ongoing.totalAmount, 0);
  assert.equal(ongoing.commission, 0);
  assert.equal(ongoing.staffPayment, 0);

  const shortVisit = calculateDispatchMoney(
    record({ id: "short", start: at(7, 19, 0), minutes: 10 }),
    [],
  );
  assert.equal(shortVisit.durationHours, 0);
  assert.equal(shortVisit.totalAmount, 0);
  assert.equal(shortVisit.commission, 10000);
  assert.equal(shortVisit.staffPayment, -10000);

  const finishedAfterOngoing = repriceStaffDay([
    record({ id: "open", start: at(7, 19, 0), minutes: 0 }),
    record({ id: "done", start: at(7, 20, 0), minutes: 60 }),
  ]);
  assert.equal(finishedAfterOngoing[0].commission, 0);
  assert.equal(finishedAfterOngoing[0].staffPayment, 0);
  assert.equal(finishedAfterOngoing[1].commission, 30000);
  assert.equal(finishedAfterOngoing[1].staffPayment, 30000);
});

test("반타임 판정 구간은 그대로이고 12월 7일 이후 금액만 바뀐다", () => {
  const autoHalf = calculateDispatchMoney(
    record({ id: "auto-half", start: at(7, 19, 0), minutes: 90 }),
    [],
  );
  assert.equal(autoHalf.durationHours, 1.5);
  assert.equal(autoHalf.totalAmount, 90000);
  assert.equal(autoHalf.commission, 40000);
  assert.equal(autoHalf.staffPayment, 50000);

  const roundedUp = calculateDispatchMoney(
    record({ id: "up", start: at(7, 19, 0), minutes: 90, isRoundUp: true }),
    [],
  );
  assert.equal(roundedUp.durationHours, 2);
  assert.equal(roundedUp.totalAmount, 120000);
  assert.equal(roundedUp.commission, 35000);
  assert.equal(roundedUp.staffPayment, 85000);

  const noHalf = calculateDispatchMoney(
    record({ id: "no", start: at(7, 19, 0), minutes: 90, isNoBanti: true }),
    [],
  );
  assert.equal(noHalf.durationHours, 1);
  assert.equal(noHalf.totalAmount, 60000);
  assert.equal(noHalf.commission, 30000);

  const gap = calculateDispatchMoney(
    record({ id: "gap", start: at(7, 19, 0), minutes: 95 }),
    [],
  );
  assert.equal(gap.durationHours, 1);
  assert.equal(gap.totalAmount, 60000);
  assert.equal(gap.commission, 30000);

  const forcedHalf = calculateDispatchMoney(
    record({ id: "force", start: at(7, 19, 0), minutes: 95, isBanti: true }),
    [],
  );
  assert.equal(forcedHalf.durationHours, 1.5);
  assert.equal(forcedHalf.totalAmount, 90000);
});

test("2026-12-06 커피는 시간당 5만, 정타임 수수료 1만, 반타임은 기존 누적 차액이다", () => {
  const oneHour = calculateDispatchMoney(
    record({ id: "old-full", date: OLD_DATE, start: at(6, 19, 0), minutes: 60 }),
    [],
  );
  assert.equal(oneHour.totalAmount, 50000);
  assert.equal(oneHour.commission, 10000);
  assert.equal(oneHour.staffPayment, 40000);

  const firstHalf = record({
    id: "old-half-1",
    date: OLD_DATE,
    start: at(6, 19, 0),
    minutes: 30,
    durationHours: 0.5,
    totalAmount: 25000,
    commission: 10000,
    staffPayment: 15000,
  });
  const secondHalf = record({
    id: "old-half-2",
    date: OLD_DATE,
    start: at(6, 21, 0),
    minutes: 30,
  });
  const secondMoney = calculateLegacyDispatchMoney(secondHalf, [firstHalf]);
  assert.equal(secondMoney.totalAmount, 25000);
  assert.equal(secondMoney.commission, 5000);
  assert.equal(secondMoney.staffPayment, 20000);

  const repriced = repriceStaffDay([firstHalf, secondHalf]);
  assert.equal(repriced[0].totalAmount, 25000);
  assert.equal(repriced[0].commission, 10000);
  assert.equal(repriced[1].commission, 5000);
  assert.deepEqual(planNewTableRebalance([firstHalf, secondHalf]), []);
});

test("12월 6일 계산은 뒤에 있는 기록도 이전 반타임으로 센다", () => {
  const later = record({
    id: "later-half",
    date: OLD_DATE,
    start: at(6, 23, 0),
    minutes: 30,
    durationHours: 0.5,
    commission: 10000,
    totalAmount: 25000,
    staffPayment: 15000,
  });
  const earlier = record({
    id: "earlier-half",
    date: OLD_DATE,
    start: at(6, 19, 0),
    minutes: 30,
  });
  const money = calculateDispatchMoney(earlier, [later]);
  assert.equal(money.totalAmount, 25000);
  assert.equal(money.commission, 5000);
  assert.equal(money.staffPayment, 20000);
});

test("12월 6일 커피의 올림·반티 해제·35분·내림은 기존 금액이다", () => {
  const roundedUp = calculateLegacyDispatchMoney(
    record({
      id: "up",
      date: OLD_DATE,
      start: at(6, 19, 0),
      minutes: 90,
      isRoundUp: true,
    }),
    [],
  );
  assert.equal(roundedUp.durationHours, 2);
  assert.equal(roundedUp.totalAmount, 100000);
  assert.equal(roundedUp.commission, 20000);
  assert.equal(roundedUp.staffPayment, 80000);

  const noHalf = calculateLegacyDispatchMoney(
    record({
      id: "no",
      date: OLD_DATE,
      start: at(6, 19, 0),
      minutes: 90,
      isNoBanti: true,
    }),
    [],
  );
  assert.equal(noHalf.durationHours, 1);
  assert.equal(noHalf.totalAmount, 50000);
  assert.equal(noHalf.commission, 10000);

  const gap = calculateLegacyDispatchMoney(
    record({ id: "gap", date: OLD_DATE, start: at(6, 19, 0), minutes: 95 }),
    [],
  );
  assert.equal(gap.durationHours, 1);
  assert.equal(gap.totalAmount, 50000);
  assert.equal(gap.commission, 10000);

  const downHalf = calculateLegacyDispatchMoney(
    record({
      id: "down-half",
      date: OLD_DATE,
      start: at(6, 19, 0),
      minutes: 90,
      isRoundDownHalf: true,
    }),
    [],
  );
  assert.equal(downHalf.durationHours, 0.5);
  assert.equal(downHalf.totalAmount, 25000);
  assert.equal(downHalf.commission, 20000);
  assert.equal(downHalf.staffPayment, 5000);

  const downFull = calculateLegacyDispatchMoney(
    record({
      id: "down-full",
      date: OLD_DATE,
      start: at(6, 19, 0),
      minutes: 90,
      isRoundDownFull: true,
    }),
    [],
  );
  assert.equal(downFull.durationHours, 0);
  assert.equal(downFull.totalAmount, 0);
  assert.equal(downFull.commission, 10000);
  assert.equal(downFull.staffPayment, -10000);

  const extra = calculateLegacyDispatchMoney(
    record({
      id: "extra",
      date: OLD_DATE,
      start: at(6, 19, 0),
      minutes: 60,
      extraFullUnits: 1,
    }),
    [],
  );
  assert.equal(extra.durationHours, 2);
  assert.equal(extra.totalAmount, 100000);
  assert.equal(extra.commission, 20000);
  assert.equal(extra.staffPayment, 80000);
});

test("하퍼는 12월 20일까지 기존 단가이고 퍼블릭은 12월 20일까지 기존 단가다", () => {
  for (const date of [OLD_DATE, NEW_DATE, HOPPER_OLD_DATE]) {
    const day = Number(date.slice(8, 10));
    const hopper = calculateDispatchMoney(
      record({
        id: `hopper-${date}`,
        date,
        systemType: "HOPPER",
        staffName: "하퍼 요셉",
        start: at(day, 19, 0),
        minutes: 60,
      }),
      [],
    );
    assert.equal(hopper.totalAmount, 100000);
    assert.equal(hopper.commission, 10000);
    assert.equal(hopper.staffPayment, 90000);

    const hopperHalf = calculateDispatchMoney(
      record({
        id: `hopper-half-${date}`,
        date,
        systemType: "HOPPER",
        staffName: "하퍼 요셉",
        start: at(day, 21, 0),
        minutes: 30,
      }),
      [],
    );
    assert.equal(hopperHalf.totalAmount, 50000);
    assert.equal(hopperHalf.commission, 10000);
    assert.equal(hopperHalf.staffPayment, 40000);
  }

  for (const date of [OLD_DATE, NEW_DATE, HOPPER_OLD_DATE]) {
    const day = Number(date.slice(8, 10));
    const publicHour = calculateDispatchMoney(
      record({
        id: `public-${date}`,
        date,
        systemType: "PUBLIC",
        staffName: "퍼블릭 민서",
        start: at(day, 19, 0),
        minutes: 60,
      }),
      [],
    );
    assert.equal(publicHour.totalAmount, 80000);
    assert.equal(publicHour.commission, 10000);
    assert.equal(publicHour.staffPayment, 70000);
  }
});

test("하퍼 단가는 12월 21일부터 청구 11만이고 반타임은 그 절반이다", () => {
  assert.equal(LEGACY_HOPPER_HOURLY_RATE, 100000);
  assert.equal(HOPPER_HOURLY_RATE, 110000);
  assert.equal(hopperHourlyRate(HOPPER_OLD_DATE), 100000);
  assert.equal(hopperHourlyRate(HOPPER_NEW_DATE), 110000);
  assert.equal(hopperHourlyRate("2026-12-22"), 110000);

  const hopper = calculateDispatchMoney(
    record({
      id: "hopper-new",
      date: HOPPER_NEW_DATE,
      systemType: "HOPPER",
      staffName: "하퍼 요셉",
      start: at(21, 19, 0),
      minutes: 60,
    }),
    [],
  );
  assert.equal(hopper.durationHours, 1);
  assert.equal(hopper.totalAmount, 110000);
  assert.equal(hopper.commission, 10000);
  assert.equal(hopper.staffPayment, 100000);

  const hopperHalf = calculateDispatchMoney(
    record({
      id: "hopper-new-half",
      date: HOPPER_NEW_DATE,
      systemType: "HOPPER",
      staffName: "하퍼 요셉",
      start: at(21, 21, 0),
      minutes: 30,
    }),
    [],
  );
  assert.equal(hopperHalf.durationHours, 0.5);
  assert.equal(hopperHalf.totalAmount, 55000);
  assert.equal(hopperHalf.commission, 10000);
  assert.equal(hopperHalf.staffPayment, 45000);

  const laterDay = calculateDispatchMoney(
    record({
      id: "hopper-later",
      date: "2026-12-22",
      systemType: "HOPPER",
      staffName: "하퍼 요셉",
      start: at(22, 19, 0),
      minutes: 60,
    }),
    [],
  );
  assert.equal(laterDay.totalAmount, 110000);
  assert.equal(laterDay.staffPayment, 100000);
});

test("12월 21일 하퍼의 연장·반티·팁·추가 정타임은 새 청구 단가에 기존 단위 수수료를 쓴다", () => {
  const extended = calculateDispatchMoney(
    record({
      id: "hopper-extend",
      date: HOPPER_NEW_DATE,
      systemType: "HOPPER",
      staffName: "하퍼 요셉",
      start: at(21, 19, 0),
      minutes: 90,
    }),
    [],
  );
  assert.equal(extended.durationHours, 1.5);
  assert.equal(extended.totalAmount, 165000);
  assert.equal(extended.commission, 20000);
  assert.equal(extended.staffPayment, 145000);

  const twoHours = calculateDispatchMoney(
    record({
      id: "hopper-two",
      date: HOPPER_NEW_DATE,
      systemType: "HOPPER",
      staffName: "하퍼 요셉",
      start: at(21, 19, 0),
      minutes: 120,
    }),
    [],
  );
  assert.equal(twoHours.durationHours, 2);
  assert.equal(twoHours.totalAmount, 220000);
  assert.equal(twoHours.commission, 20000);
  assert.equal(twoHours.staffPayment, 200000);

  const tipped = calculateDispatchMoney(
    record({
      id: "hopper-tip",
      date: HOPPER_NEW_DATE,
      systemType: "HOPPER",
      staffName: "하퍼 요셉",
      start: at(21, 19, 0),
      minutes: 60,
      tip: 5000,
    }),
    [],
  );
  assert.equal(tipped.totalAmount, 110000);
  assert.equal(tipped.commission, 10000);
  assert.equal(tipped.staffPayment, 105000);

  const extra = calculateLegacyDispatchMoney(
    record({
      id: "hopper-extra",
      date: HOPPER_NEW_DATE,
      systemType: "HOPPER",
      staffName: "하퍼 요셉",
      start: at(21, 19, 0),
      minutes: 60,
      extraFullUnits: 1,
    }),
    [],
  );
  assert.equal(extra.durationHours, 2);
  assert.equal(extra.totalAmount, 220000);
  assert.equal(extra.commission, 20000);
  assert.equal(extra.staffPayment, 200000);

  const forcedHalf = calculateDispatchMoney(
    record({
      id: "hopper-force-half",
      date: HOPPER_NEW_DATE,
      systemType: "HOPPER",
      staffName: "하퍼 요셉",
      start: at(21, 19, 0),
      minutes: 95,
      isBanti: true,
    }),
    [],
  );
  assert.equal(forcedHalf.durationHours, 1.5);
  assert.equal(forcedHalf.totalAmount, 165000);
  assert.equal(forcedHalf.commission, 20000);
  assert.equal(forcedHalf.staffPayment, 145000);
});

test("12월 20일 하퍼의 연장과 12월 21일 커피 단가는 그대로다", () => {
  const oldExtended = calculateDispatchMoney(
    record({
      id: "hopper-old-extend",
      date: HOPPER_OLD_DATE,
      systemType: "HOPPER",
      staffName: "하퍼 요셉",
      start: at(20, 19, 0),
      minutes: 90,
    }),
    [],
  );
  assert.equal(oldExtended.durationHours, 1.5);
  assert.equal(oldExtended.totalAmount, 150000);
  assert.equal(oldExtended.commission, 20000);
  assert.equal(oldExtended.staffPayment, 130000);

  const coffee = calculateDispatchMoney(
    record({
      id: "coffee-after-hopper",
      date: HOPPER_NEW_DATE,
      start: at(21, 19, 0),
      minutes: 60,
    }),
    [],
  );
  assert.equal(coffee.totalAmount, 60000);
  assert.equal(coffee.commission, 30000);
  assert.equal(coffee.staffPayment, 30000);
});

test("같은 날 하퍼 기록은 커피 수수료에 끼지 않고 자기 금액을 유지한다", () => {
  const hopper = record({
    id: "hopper",
    systemType: "HOPPER",
    staffName: "커피 한가람",
    start: at(7, 19, 0),
    minutes: 60,
    durationHours: 1,
    totalAmount: 100000,
    commission: 10000,
    staffPayment: 90000,
  });
  const table = record({
    id: "table",
    start: at(7, 21, 0),
    minutes: 60,
    durationHours: 1,
    totalAmount: 50000,
    commission: 10000,
    staffPayment: 40000,
  });
  const priced = repriceStaffDay([hopper, table]);
  assert.equal(priced[0].totalAmount, 100000);
  assert.equal(priced[0].commission, 10000);
  assert.equal(priced[0].staffPayment, 90000);
  assert.equal(priced[1].totalAmount, 60000);
  assert.equal(priced[1].commission, 30000);
  assert.equal(priced[1].staffPayment, 30000);

  const patches = planNewTableRebalance([hopper, table]);
  assert.deepEqual(
    patches.map((patch) => patch.id),
    ["table"],
  );
});

test("12월 21일 같은 날 하퍼는 새 단가이고 커피 수수료 재분배에는 끼지 않는다", () => {
  const hopper = record({
    id: "hopper-new-day",
    date: HOPPER_NEW_DATE,
    systemType: "HOPPER",
    staffName: "커피 한가람",
    start: at(21, 19, 0),
    minutes: 60,
    durationHours: 1,
    totalAmount: 100000,
    commission: 10000,
    staffPayment: 90000,
  });
  const table = record({
    id: "table-new-day",
    date: HOPPER_NEW_DATE,
    start: at(21, 21, 0),
    minutes: 60,
    durationHours: 1,
    totalAmount: 50000,
    commission: 10000,
    staffPayment: 40000,
  });
  const priced = repriceStaffDay([hopper, table]);
  assert.equal(priced[0].totalAmount, 110000);
  assert.equal(priced[0].commission, 10000);
  assert.equal(priced[0].staffPayment, 100000);
  assert.equal(priced[1].totalAmount, 60000);
  assert.equal(priced[1].commission, 30000);
  assert.equal(priced[1].staffPayment, 30000);

  const patches = planNewTableRebalance([hopper, table]);
  assert.deepEqual(
    patches.map((patch) => patch.id),
    ["table-new-day"],
  );
});

test("퍼블릭 단가는 12월 21일부터 청구 9만이고 반타임은 그 절반이다", () => {
  assert.equal(LEGACY_PUBLIC_HOURLY_RATE, 80000);
  assert.equal(PUBLIC_HOURLY_RATE, 90000);
  assert.equal(PUBLIC_UNIT_COMMISSION, 10000);
  assert.equal(PUBLIC_ATTENDANCE_FEE, 20000);
  assert.equal(PUBLIC_OPERATING_FEE, 0);
  assert.equal(publicHourlyRate(PUBLIC_OLD_DATE), 80000);
  assert.equal(publicHourlyRate(PUBLIC_NEW_DATE), 90000);
  assert.equal(publicHourlyRate("2026-12-22"), 90000);

  const publicHour = calculateDispatchMoney(
    record({
      id: "public-new",
      date: PUBLIC_NEW_DATE,
      systemType: "PUBLIC",
      staffName: "퍼블릭 민서",
      start: at(21, 19, 0),
      minutes: 60,
    }),
    [],
  );
  assert.equal(publicHour.durationHours, 1);
  assert.equal(publicHour.totalAmount, 90000);
  assert.equal(publicHour.commission, 10000);
  assert.equal(publicHour.staffPayment, 80000);

  const publicHalf = calculateDispatchMoney(
    record({
      id: "public-new-half",
      date: PUBLIC_NEW_DATE,
      systemType: "PUBLIC",
      staffName: "퍼블릭 민서",
      start: at(21, 21, 0),
      minutes: 30,
    }),
    [],
  );
  assert.equal(publicHalf.durationHours, 0.5);
  assert.equal(publicHalf.totalAmount, 45000);
  assert.equal(publicHalf.commission, 10000);
  assert.equal(publicHalf.staffPayment, 35000);

  const laterDay = calculateDispatchMoney(
    record({
      id: "public-later",
      date: "2026-12-22",
      systemType: "PUBLIC",
      staffName: "퍼블릭 민서",
      start: at(22, 19, 0),
      minutes: 60,
    }),
    [],
  );
  assert.equal(laterDay.totalAmount, 90000);
  assert.equal(laterDay.staffPayment, 80000);
});

test("12월 20일 퍼블릭 반타임과 12월 21일 하퍼·커피 단가는 그대로다", () => {
  const oldHalf = calculateDispatchMoney(
    record({
      id: "public-old-half",
      date: PUBLIC_OLD_DATE,
      systemType: "PUBLIC",
      staffName: "퍼블릭 민서",
      start: at(20, 21, 0),
      minutes: 30,
    }),
    [],
  );
  assert.equal(oldHalf.durationHours, 0.5);
  assert.equal(oldHalf.totalAmount, 40000);
  assert.equal(oldHalf.commission, 10000);
  assert.equal(oldHalf.staffPayment, 30000);

  const hopper = calculateDispatchMoney(
    record({
      id: "hopper-after-public",
      date: PUBLIC_NEW_DATE,
      systemType: "HOPPER",
      staffName: "하퍼 요셉",
      start: at(21, 19, 0),
      minutes: 60,
    }),
    [],
  );
  assert.equal(hopper.totalAmount, 110000);
  assert.equal(hopper.commission, 10000);
  assert.equal(hopper.staffPayment, 100000);

  const coffee = calculateDispatchMoney(
    record({
      id: "coffee-after-public",
      date: PUBLIC_NEW_DATE,
      start: at(21, 19, 0),
      minutes: 60,
    }),
    [],
  );
  assert.equal(coffee.totalAmount, 60000);
  assert.equal(coffee.commission, 30000);
  assert.equal(coffee.staffPayment, 30000);
});

test("12월 21일 퍼블릭의 연장·반티·팁·추가 정타임은 새 청구 단가에 기존 단위 수수료를 쓴다", () => {
  const extended = calculateDispatchMoney(
    record({
      id: "public-extend",
      date: PUBLIC_NEW_DATE,
      systemType: "PUBLIC",
      staffName: "퍼블릭 민서",
      start: at(21, 19, 0),
      minutes: 90,
    }),
    [],
  );
  assert.equal(extended.durationHours, 1.5);
  assert.equal(extended.totalAmount, 135000);
  assert.equal(extended.commission, 20000);
  assert.equal(extended.staffPayment, 115000);

  const twoHours = calculateDispatchMoney(
    record({
      id: "public-two",
      date: PUBLIC_NEW_DATE,
      systemType: "PUBLIC",
      staffName: "퍼블릭 민서",
      start: at(21, 19, 0),
      minutes: 120,
    }),
    [],
  );
  assert.equal(twoHours.totalAmount, 180000);
  assert.equal(twoHours.commission, 20000);
  assert.equal(twoHours.staffPayment, 160000);

  const tipped = calculateDispatchMoney(
    record({
      id: "public-tip",
      date: PUBLIC_NEW_DATE,
      systemType: "PUBLIC",
      staffName: "퍼블릭 민서",
      start: at(21, 19, 0),
      minutes: 60,
      tip: 5000,
    }),
    [],
  );
  assert.equal(tipped.totalAmount, 90000);
  assert.equal(tipped.commission, 10000);
  assert.equal(tipped.staffPayment, 85000);

  const extra = calculateLegacyDispatchMoney(
    record({
      id: "public-extra",
      date: PUBLIC_NEW_DATE,
      systemType: "PUBLIC",
      staffName: "퍼블릭 민서",
      start: at(21, 19, 0),
      minutes: 60,
      extraFullUnits: 1,
    }),
    [],
  );
  assert.equal(extra.durationHours, 2);
  assert.equal(extra.totalAmount, 180000);
  assert.equal(extra.commission, 20000);
  assert.equal(extra.staffPayment, 160000);

  const forcedHalf = calculateDispatchMoney(
    record({
      id: "public-force-half",
      date: PUBLIC_NEW_DATE,
      systemType: "PUBLIC",
      staffName: "퍼블릭 민서",
      start: at(21, 19, 0),
      minutes: 95,
      isBanti: true,
    }),
    [],
  );
  assert.equal(forcedHalf.durationHours, 1.5);
  assert.equal(forcedHalf.totalAmount, 135000);
  assert.equal(forcedHalf.commission, 20000);
  assert.equal(forcedHalf.staffPayment, 115000);
});

test("퍼블릭 최종입금은 12월 20일까지 기존 공제이고 12월 21일부터 출근비 2만·운영비 0원이다", () => {
  const oldHour = calculateDispatchMoney(
    record({
      id: "public-old-deposit",
      date: PUBLIC_OLD_DATE,
      systemType: "PUBLIC",
      staffName: "퍼블릭 민서",
      start: at(20, 19, 0),
      minutes: 60,
    }),
    [],
  );
  assert.equal(
    calculateExpectedDeposit({
      date: PUBLIC_OLD_DATE,
      isDirect: true,
      staffType: "PUBLIC",
      totalStaffPayment: oldHour.staffPayment,
      totalCollection: oldHour.totalAmount,
      totalTip: 0,
    }),
    70000,
  );
  assert.equal(
    calculateExpectedDeposit({
      date: PUBLIC_OLD_DATE,
      isDirect: false,
      staffType: "PUBLIC",
      totalStaffPayment: oldHour.staffPayment,
      totalCollection: oldHour.totalAmount,
      totalTip: 0,
    }),
    50000,
  );

  const newHour = calculateDispatchMoney(
    record({
      id: "public-new-deposit",
      date: PUBLIC_NEW_DATE,
      systemType: "PUBLIC",
      staffName: "퍼블릭 민서",
      start: at(21, 19, 0),
      minutes: 60,
    }),
    [],
  );
  assert.equal(
    calculateExpectedDeposit({
      date: PUBLIC_NEW_DATE,
      isDirect: true,
      staffType: "PUBLIC",
      totalStaffPayment: newHour.staffPayment,
      totalCollection: newHour.totalAmount,
      totalTip: 0,
    }),
    60000,
  );
  assert.equal(
    calculateExpectedDeposit({
      date: PUBLIC_NEW_DATE,
      isDirect: false,
      staffType: "PUBLIC",
      totalStaffPayment: newHour.staffPayment,
      totalCollection: newHour.totalAmount,
      totalTip: 0,
    }),
    70000,
  );

  const newHalf = calculateDispatchMoney(
    record({
      id: "public-new-half-deposit",
      date: PUBLIC_NEW_DATE,
      systemType: "PUBLIC",
      staffName: "퍼블릭 민서",
      start: at(21, 21, 0),
      minutes: 30,
    }),
    [],
  );
  assert.equal(
    calculateExpectedDeposit({
      date: PUBLIC_NEW_DATE,
      isDirect: true,
      staffType: "PUBLIC",
      totalStaffPayment: newHalf.staffPayment,
      totalCollection: newHalf.totalAmount,
      totalTip: 0,
    }),
    15000,
  );
  assert.equal(
    calculateExpectedDeposit({
      date: PUBLIC_NEW_DATE,
      isDirect: false,
      staffType: "PUBLIC",
      totalStaffPayment: newHalf.staffPayment,
      totalCollection: newHalf.totalAmount,
      totalTip: 0,
    }),
    25000,
  );

  const newExtended = calculateDispatchMoney(
    record({
      id: "public-new-extend-deposit",
      date: PUBLIC_NEW_DATE,
      systemType: "PUBLIC",
      staffName: "퍼블릭 민서",
      start: at(21, 19, 0),
      minutes: 90,
    }),
    [],
  );
  assert.equal(newExtended.totalAmount, 135000);
  assert.equal(newExtended.staffPayment, 115000);
  assert.equal(
    calculateExpectedDeposit({
      date: PUBLIC_NEW_DATE,
      isDirect: true,
      staffType: "PUBLIC",
      totalStaffPayment: newExtended.staffPayment,
      totalCollection: newExtended.totalAmount,
      totalTip: 0,
    }),
    95000,
  );
  assert.equal(
    calculateExpectedDeposit({
      date: PUBLIC_NEW_DATE,
      isDirect: false,
      staffType: "PUBLIC",
      totalStaffPayment: newExtended.staffPayment,
      totalCollection: newExtended.totalAmount,
      totalTip: 0,
    }),
    115000,
  );

  assert.equal(
    calculateExpectedDeposit({
      date: PUBLIC_NEW_DATE,
      isDirect: true,
      staffType: "HOPPER",
      totalStaffPayment: 100000,
      totalCollection: 110000,
      totalTip: 0,
    }),
    80000,
  );
  assert.equal(
    calculateExpectedDeposit({
      date: PUBLIC_NEW_DATE,
      isDirect: false,
      staffType: "HOPPER",
      totalStaffPayment: 100000,
      totalCollection: 110000,
      totalTip: 0,
    }),
    80000,
  );
  assert.equal(
    calculateExpectedDeposit({
      date: PUBLIC_NEW_DATE,
      isDirect: true,
      staffType: "COFFEE",
      totalStaffPayment: 30000,
      totalCollection: 60000,
      totalTip: 0,
    }),
    30000,
  );
  assert.equal(
    calculateExpectedDeposit({
      date: PUBLIC_NEW_DATE,
      isDirect: false,
      staffType: "COFFEE",
      totalStaffPayment: 30000,
      totalCollection: 60000,
      totalTip: 0,
    }),
    30000,
  );
});

test("하퍼 12만 단가는 12월 28일부터이고 반타임은 6만이며 수수료는 그대로다", () => {
  const highHistory = [
    { rate: 120000 as const, effectiveDate: HOPPER_TIER_START_DATE },
  ];
  assert.equal(HOPPER_HIGH_HOURLY_RATE, 120000);
  assert.equal(hopperHourlyRate("2026-12-27", highHistory), 110000);
  assert.equal(hopperHourlyRate(HOPPER_TIER_START_DATE, highHistory), 120000);
  assert.equal(hopperHourlyRate("2026-12-30", highHistory), 120000);
  assert.equal(hopperHourlyRate(HOPPER_TIER_START_DATE), 110000);

  const before = calculateDispatchMoney(
    record({
      id: "hopper-before-tier",
      date: "2026-12-27",
      systemType: "HOPPER",
      staffName: "하퍼 가람",
      start: at(27, 19, 0),
      minutes: 60,
      hopperTcRateHistory: highHistory,
    }),
    [],
  );
  assert.equal(before.totalAmount, 110000);
  assert.equal(before.commission, 10000);
  assert.equal(before.staffPayment, 100000);

  const full = calculateDispatchMoney(
    record({
      id: "hopper-high",
      date: HOPPER_TIER_START_DATE,
      systemType: "HOPPER",
      staffName: "하퍼 가람",
      start: at(28, 19, 0),
      minutes: 60,
      hopperTcRateHistory: highHistory,
    }),
    [],
  );
  assert.equal(full.durationHours, 1);
  assert.equal(full.totalAmount, 120000);
  assert.equal(full.commission, 10000);
  assert.equal(full.staffPayment, 110000);

  const half = calculateDispatchMoney(
    record({
      id: "hopper-high-half",
      date: HOPPER_TIER_START_DATE,
      systemType: "HOPPER",
      staffName: "하퍼 가람",
      start: at(28, 21, 0),
      minutes: 30,
      hopperTcRateHistory: highHistory,
    }),
    [],
  );
  assert.equal(half.durationHours, 0.5);
  assert.equal(half.totalAmount, 60000);
  assert.equal(half.commission, 10000);
  assert.equal(half.staffPayment, 50000);

  const unset = calculateDispatchMoney(
    record({
      id: "hopper-unset",
      date: HOPPER_TIER_START_DATE,
      systemType: "HOPPER",
      staffName: "하퍼 나래",
      start: at(28, 19, 0),
      minutes: 60,
    }),
    [],
  );
  assert.equal(unset.totalAmount, 110000);
  assert.equal(unset.commission, 10000);
  assert.equal(unset.staffPayment, 100000);

  const laterBack = calculateDispatchMoney(
    record({
      id: "hopper-back",
      date: "2026-12-31",
      systemType: "HOPPER",
      staffName: "하퍼 가람",
      start: at(31, 19, 0),
      minutes: 60,
      hopperTcRateHistory: [
        { rate: 120000, effectiveDate: "2026-12-28" },
        { rate: 110000, effectiveDate: "2026-12-31" },
      ],
    }),
    [],
  );
  assert.equal(laterBack.totalAmount, 110000);
  assert.equal(laterBack.staffPayment, 100000);

  const publicHour = calculateDispatchMoney(
    record({
      id: "public-after-tier",
      date: HOPPER_TIER_START_DATE,
      systemType: "PUBLIC",
      staffName: "퍼블릭 민서",
      start: at(28, 19, 0),
      minutes: 60,
      hopperTcRateHistory: highHistory,
    }),
    [],
  );
  assert.equal(publicHour.totalAmount, 90000);
  assert.equal(publicHour.staffPayment, 80000);

  assert.equal(
    calculateExpectedDeposit({
      date: HOPPER_TIER_START_DATE,
      isDirect: true,
      staffType: "HOPPER",
      totalStaffPayment: full.staffPayment,
      totalCollection: full.totalAmount,
      totalTip: 0,
    }),
    90000,
  );
});

test("12월 6일 커피 기록은 저장 금액이 새 규칙과 달라도 수정 대상이 아니다", () => {
  const oldRecord = record({
    id: "frozen",
    date: OLD_DATE,
    start: at(6, 19, 0),
    minutes: 60,
    durationHours: 1,
    totalAmount: 50000,
    commission: 10000,
    staffPayment: 40000,
  });
  assert.deepEqual(planNewTableRebalance([oldRecord]), []);
  const money = calculateDispatchMoney(oldRecord, []);
  assert.equal(money.totalAmount, 50000);
  assert.equal(money.commission, 10000);
  assert.equal(money.staffPayment, 40000);
});
