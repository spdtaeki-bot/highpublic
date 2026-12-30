import assert from "node:assert/strict";
import test from "node:test";
import {
  assignedHopperHourlyRate,
  collectedAmountPatchAfterHopperReprice,
  defaultHopperTcEffectiveDate,
  highHopperTcNameSet,
  hopperTcRateOnDate,
  nextHopperTcRateHistory,
  resolveStaffForDispatch,
  HOPPER_TC_RATE_DEFAULT,
  HOPPER_TC_RATE_HIGH,
  HOPPER_TC_TIER_START_DATE,
  type HopperTcStaffRef,
} from "./hopperTcRate";
import {
  calculateDispatchMoney,
  hopperHourlyRate,
  HOPPER_HIGH_HOURLY_RATE,
  HOPPER_HOURLY_RATE,
} from "./dispatchPricing";

function staff(partial: Partial<HopperTcStaffRef> & { id: string; name: string }): HopperTcStaffRef {
  return {
    type: "HOPPER",
    ...partial,
  };
}

test("미설정 하퍼는 12월 28일 이후에도 11만이다", () => {
  const person = staff({ id: "s1", name: "하퍼 샘플가" });
  assert.equal(hopperTcRateOnDate(person, "2026-12-27"), HOPPER_TC_RATE_DEFAULT);
  assert.equal(hopperTcRateOnDate(person, "2026-12-28"), HOPPER_TC_RATE_DEFAULT);
  assert.equal(hopperHourlyRate("2026-12-28"), HOPPER_HOURLY_RATE);
});

test("12만 단가는 2026-12-28부터만 적용되고 그 전 기록은 그대로다", () => {
  const person = staff({
    id: "s2",
    name: "하퍼 샘플나",
    hopperTcRate: 120000,
    hopperTcRateEffectiveDate: "2026-12-28",
    hopperTcRateHistory: [{ rate: 120000, effectiveDate: "2026-12-28" }],
  });
  assert.equal(hopperTcRateOnDate(person, "2026-12-27"), HOPPER_TC_RATE_DEFAULT);
  assert.equal(hopperTcRateOnDate(person, "2026-12-28"), HOPPER_TC_RATE_HIGH);
  assert.equal(hopperHourlyRate("2026-12-27", 120000), HOPPER_HOURLY_RATE);
  assert.equal(hopperHourlyRate("2026-12-28", 120000), HOPPER_HIGH_HOURLY_RATE);
  assert.equal(hopperHourlyRate("2026-12-20", 120000), 100000);
});

test("이후 단가 변경은 적용 시작일 이전 기록을 다시 쓰지 않는다", () => {
  const first = nextHopperTcRateHistory(
    staff({ id: "s3", name: "하퍼 샘플다" }),
    120000,
    "2026-12-28",
  );
  const person = staff({ id: "s3", name: "하퍼 샘플다", ...first });
  const second = nextHopperTcRateHistory(person, 110000, "2026-12-31");
  const updated = staff({ id: "s3", name: "하퍼 샘플다", ...second });
  assert.equal(hopperTcRateOnDate(updated, "2026-12-28"), 120000);
  assert.equal(hopperTcRateOnDate(updated, "2026-12-30"), 120000);
  assert.equal(hopperTcRateOnDate(updated, "2026-12-31"), 110000);
});

test("같은 이름이 여러 명이면 기록의 staffId로만 단가를 가른다", () => {
  const left = staff({
    id: "same-a",
    name: "하퍼 샘플동",
    hopperTcRate: 120000,
    hopperTcRateEffectiveDate: "2026-12-28",
    hopperTcRateHistory: [{ rate: 120000, effectiveDate: "2026-12-28" }],
  });
  const right = staff({ id: "same-b", name: "하퍼 샘플동" });
  const roster = [left, right];
  assert.equal(
    resolveStaffForDispatch(roster, {
      staffName: "하퍼 샘플동",
      date: "2026-12-28",
    }),
    undefined,
  );
  assert.equal(
    assignedHopperHourlyRate(roster, {
      staffName: "하퍼 샘플동",
      date: "2026-12-28",
    }),
    110000,
  );
  assert.equal(
    assignedHopperHourlyRate(roster, {
      staffId: "same-a",
      staffName: "하퍼 샘플동",
      date: "2026-12-28",
    }),
    120000,
  );
  assert.equal(
    assignedHopperHourlyRate(roster, {
      staffId: "same-b",
      staffName: "하퍼 샘플동",
      date: "2026-12-28",
    }),
    110000,
  );
});

test("12만 하퍼의 정타임·반타임은 청구만 오르고 단위 수수료는 그대로다", () => {
  const hour = calculateDispatchMoney(
    {
      id: "high-hour",
      staffName: "하퍼 샘플나",
      date: "2026-12-28",
      systemType: "HOPPER",
      startTime: new Date(2026, 11, 28, 19, 0, 0, 0),
      endTime: new Date(2026, 11, 28, 20, 0, 0, 0),
      hopperHourlyRate: 120000,
    },
    [],
  );
  assert.equal(hour.totalAmount, 120000);
  assert.equal(hour.commission, 10000);
  assert.equal(hour.staffPayment, 110000);

  const half = calculateDispatchMoney(
    {
      id: "high-half",
      staffName: "하퍼 샘플나",
      date: "2026-12-29",
      systemType: "HOPPER",
      startTime: new Date(2026, 11, 29, 19, 0, 0, 0),
      endTime: new Date(2026, 11, 29, 19, 30, 0, 0),
      hopperHourlyRate: 120000,
    },
    [],
  );
  assert.equal(half.durationHours, 0.5);
  assert.equal(half.totalAmount, 60000);
  assert.equal(half.commission, 10000);
  assert.equal(half.staffPayment, 50000);
});

test("12월 28일 이전 하퍼와 퍼블릭·커피는 12만 지정이 있어도 그대로다", () => {
  const oldHopper = calculateDispatchMoney(
    {
      id: "old-hopper",
      staffName: "하퍼 샘플나",
      date: "2026-12-27",
      systemType: "HOPPER",
      startTime: new Date(2026, 11, 27, 19, 0, 0, 0),
      endTime: new Date(2026, 11, 27, 20, 0, 0, 0),
      hopperHourlyRate: 120000,
    },
    [],
  );
  assert.equal(oldHopper.totalAmount, 110000);
  assert.equal(oldHopper.staffPayment, 100000);

  const coffee = calculateDispatchMoney(
    {
      id: "coffee",
      staffName: "커피 샘플가",
      date: "2026-12-28",
      systemType: "TABLE",
      startTime: new Date(2026, 11, 28, 19, 0, 0, 0),
      endTime: new Date(2026, 11, 28, 20, 0, 0, 0),
      hopperHourlyRate: 120000,
    },
    [],
  );
  assert.equal(coffee.totalAmount, 60000);
});

test("이미 전액 수금된 기록은 받은 금액을 고정하고 차액만 미수로 남긴다", () => {
  const patch = collectedAmountPatchAfterHopperReprice(
    { paymentMethod: "TRANSFER", totalAmount: 110000 },
    110000,
    120000,
  );
  assert.equal(patch.collectedAmount, 110000);
  assert.equal(patch.wasUnpaid, true);

  const historyPatch = collectedAmountPatchAfterHopperReprice(
    {
      paymentMethod: "UNPAID",
      collectionHistory: [{ amount: 110000 }],
      totalAmount: 110000,
    },
    110000,
    120000,
  );
  assert.equal(historyPatch.collectedAmount, undefined);
  assert.equal(historyPatch.wasUnpaid, true);
});

test("첫 지정은 2026-12-28을 기본 적용일로 쓰고 표시 이름은 모두 12만일 때만 표시한다", () => {
  assert.equal(
    defaultHopperTcEffectiveDate(staff({ id: "s1", name: "하퍼 샘플가" }), "2026-12-30"),
    HOPPER_TC_TIER_START_DATE,
  );
  const high = staff({
    id: "s2",
    name: "하퍼 샘플나",
    hopperTcRate: 120000,
    hopperTcRateEffectiveDate: "2026-12-28",
    hopperTcRateHistory: [{ rate: 120000, effectiveDate: "2026-12-28" }],
  });
  const names = highHopperTcNameSet(
    [staff({ id: "s1", name: "하퍼 샘플가" }), high],
    "2026-12-30",
  );
  assert.equal(names.has("하퍼 샘플나"), true);
  assert.equal(names.has("하퍼 샘플가"), false);
});
