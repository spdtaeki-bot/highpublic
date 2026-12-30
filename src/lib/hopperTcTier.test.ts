import assert from "node:assert/strict";
import test from "node:test";
import {
  currentHopperTcRate,
  defaultHopperTierEffectiveDate,
  nextHopperTcRateHistory,
  preserveCollectedAmountPatch,
  resolveStaffForDispatch,
  showsHopperHighRateMark,
  staffNameIsUnique,
} from "./hopperTcTier";
import {
  hopperHourlyRate,
  HOPPER_HIGH_HOURLY_RATE,
  HOPPER_HOURLY_RATE,
  HOPPER_TIER_START_DATE,
} from "./dispatchPricing";

const staffA = {
  id: "staff-a",
  name: "하퍼 가람",
  type: "HOPPER" as const,
  hopperTcRateHistory: [
    { rate: 120000 as const, effectiveDate: HOPPER_TIER_START_DATE },
  ],
};

const staffB = {
  id: "staff-b",
  name: "하퍼 가람",
  type: "HOPPER" as const,
};

test("같은 이름이라도 직원 문서 id 로 단가를 가른다", () => {
  const roster = [staffA, staffB];
  assert.equal(
    resolveStaffForDispatch({ staffId: "staff-a", staffName: "하퍼 가람" }, roster)?.id,
    "staff-a",
  );
  assert.equal(
    resolveStaffForDispatch({ staffId: "staff-b", staffName: "하퍼 가람" }, roster)?.id,
    "staff-b",
  );
  assert.equal(
    resolveStaffForDispatch({ staffName: "하퍼 가람" }, roster),
    null,
  );
  assert.equal(staffNameIsUnique(staffA, roster), false);
});

test("이름이 하나면 그 직원 문서의 이력을 쓴다", () => {
  const roster = [
    staffA,
    { id: "staff-c", name: "하퍼 나래", type: "HOPPER" as const },
  ];
  assert.equal(
    resolveStaffForDispatch({ staffName: "하퍼 가람" }, roster)?.id,
    "staff-a",
  );
  assert.equal(staffNameIsUnique(staffA, roster), true);
});

test("이전 이름으로도 직원 문서를 찾는다", () => {
  const renamed = {
    ...staffA,
    name: "하퍼 가람2",
    previousNames: ["하퍼 가람"],
  };
  assert.equal(
    resolveStaffForDispatch({ staffName: "하퍼 가람" }, [renamed])?.id,
    "staff-a",
  );
});

test("12만 표시는 현재 직원 단가가 12만일 때만 켠다", () => {
  assert.equal(showsHopperHighRateMark(staffA), true);
  assert.equal(showsHopperHighRateMark(staffB), false);
  assert.equal(
    showsHopperHighRateMark({ type: "PUBLIC", hopperTcRateHistory: staffA.hopperTcRateHistory }),
    false,
  );
  assert.equal(currentHopperTcRate(staffA, "2026-12-27"), HOPPER_HOURLY_RATE);
  assert.equal(currentHopperTcRate(staffA, "2026-12-28"), HOPPER_HIGH_HOURLY_RATE);
});

test("첫 지정은 12월 28일을 기본 적용일로 두고 이후 변경은 선택 영업일을 쓴다", () => {
  assert.equal(defaultHopperTierEffectiveDate(undefined, "2026-12-30"), "2026-12-28");
  assert.equal(
    defaultHopperTierEffectiveDate(staffA.hopperTcRateHistory, "2026-12-30"),
    "2026-12-30",
  );
});

test("단가를 다시 바꿔도 이전 적용일 이력은 남긴다", () => {
  const first = nextHopperTcRateHistory({
    currentHistory: undefined,
    nextRate: 120000,
    effectiveDate: "2026-12-28",
  });
  assert.deepEqual(first, [{ rate: 120000, effectiveDate: "2026-12-28" }]);

  const later = nextHopperTcRateHistory({
    currentHistory: first,
    nextRate: 110000,
    effectiveDate: "2026-12-31",
  });
  assert.deepEqual(later, [
    { rate: 120000, effectiveDate: "2026-12-28" },
    { rate: 110000, effectiveDate: "2026-12-31" },
  ]);
  assert.equal(hopperHourlyRate("2026-12-30", later), 120000);
  assert.equal(hopperHourlyRate("2026-12-31", later), 110000);
});

test("미설정 직원을 11만으로 저장하면 이력을 만들지 않는다", () => {
  assert.deepEqual(
    nextHopperTcRateHistory({
      currentHistory: undefined,
      nextRate: 110000,
      effectiveDate: "2026-12-28",
    }),
    [],
  );
});

test("전액 수금 기록은 단가가 바뀌기 전 청구액을 수금액으로 남긴다", () => {
  assert.deepEqual(
    preserveCollectedAmountPatch({
      paymentMethod: "TRANSFER",
      totalAmount: 110000,
    }),
    { collectedAmount: 110000 },
  );
  assert.equal(
    preserveCollectedAmountPatch({
      paymentMethod: "TRANSFER",
      collectedAmount: 110000,
      totalAmount: 110000,
    }),
    null,
  );
  assert.deepEqual(
    preserveCollectedAmountPatch({
      paymentMethod: "UNPAID",
      collectionHistory: [{ amount: 50000 }],
      totalAmount: 110000,
    }),
    { collectedAmount: 50000 },
  );
  assert.equal(
    preserveCollectedAmountPatch({
      paymentMethod: "UNPAID",
      totalAmount: 110000,
    }),
    null,
  );
});
