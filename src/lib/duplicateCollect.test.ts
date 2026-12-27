import assert from "node:assert/strict";
import test from "node:test";
import type { DispatchRecord } from "../types";
import { findDuplicateCollect } from "./duplicateCollect";

const minute = new Date(2026, 9, 15, 22, 30, 12);

function record(overrides: Partial<DispatchRecord>): DispatchRecord {
  return {
    id: "r1",
    date: "2026-10-15",
    staffName: "서율",
    establishmentName: "리치",
    paymentMethod: "TRANSFER",
    totalAmount: 160_000,
    collectedAt: new Date(2026, 9, 15, 22, 30, 50),
    ...overrides,
  } as DispatchRecord;
}

const incoming = (overrides: Partial<Parameters<typeof findDuplicateCollect>[1]> = {}) => ({
  establishmentName: "홍콩",
  collectedAt: minute,
  depositorName: "",
  amount: 160_000,
  ...overrides,
});

test("같은 분이라도 다른 가게면 묻지 않는다", () => {
  assert.equal(findDuplicateCollect([record({})], incoming()), undefined);
  assert.equal(
    findDuplicateCollect(
      [record({ depositorName: "김사장" })],
      incoming({ depositorName: "이사장" }),
    ),
    undefined,
  );
  assert.equal(
    findDuplicateCollect(
      [record({ depositorName: "김사장" })],
      incoming({ depositorName: "김사장", amount: 200_000 }),
    ),
    undefined,
  );
});

test("같은 가게를 같은 분에 다시 수금하면 묻는다", () => {
  const found = findDuplicateCollect([record({})], incoming({ establishmentName: " 리치 ", amount: 1 }));
  assert.equal(found?.id, "r1");
  assert.equal(
    findDuplicateCollect(
      [record({ collectedAt: new Date(2026, 9, 15, 22, 31, 0) })],
      incoming({ establishmentName: "리치" }),
    ),
    undefined,
  );
});

test("다른 가게라도 같은 분에 입금자와 금액이 모두 같으면 묻는다", () => {
  assert.equal(
    findDuplicateCollect(
      [record({ depositorName: "김 사장" })],
      incoming({ depositorName: "김사장" }),
    )?.id,
    "r1",
  );
});

test("업소 공용 수금은 기록별 금액이 아니라 받은 금액으로 비교한다", () => {
  const shared = record({
    totalAmount: 160_000,
    collectionHistory: [
      {
        collectedAt: new Date(2026, 9, 15, 22, 30, 0),
        amount: 480_000,
        paymentMethod: "TRANSFER",
        depositorName: "김사장",
        isShared: true,
      },
    ],
  });
  assert.ok(findDuplicateCollect([shared], incoming({ depositorName: "김사장", amount: 480_000 })));
  assert.equal(
    findDuplicateCollect([shared], incoming({ depositorName: "김사장", amount: 160_000 })),
    undefined,
  );
});

test("미수 기록과 다른 해의 같은 날짜, 시각은 중복이 아니다", () => {
  assert.equal(
    findDuplicateCollect(
      [
        record({ paymentMethod: "UNPAID" }),
        record({ id: "old", collectedAt: new Date(2025, 9, 15, 22, 30) }),
      ],
      incoming({ establishmentName: "리치" }),
    ),
    undefined,
  );
});
