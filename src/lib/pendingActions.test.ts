import assert from "node:assert/strict";
import test from "node:test";
import type { DispatchRecord } from "../types.ts";
import {
  dispatchDocId,
  dropReflectedOps,
  isOngoingRecord,
  overlayOff,
  overlayRecords,
  type PendingOp,
} from "./pendingActions.ts";

const DATE = "2026-10-15";
const at = (time: string) => new Date(`2026-10-15T${time}:00`);

const record = (id: string, start: string, end = start, extra = {}): DispatchRecord & { id: string } =>
  ({
    id,
    staffName: "박선아",
    establishmentName: "홍콩",
    date: DATE,
    startTime: at(start),
    endTime: at(end),
    totalAmount: 0,
    ...extra,
  }) as DispatchRecord & { id: string };

const start: PendingOp = { key: "a", date: DATE, kind: "start", record: record("r1", "21:00") };
const finish: PendingOp = { key: "b", date: DATE, kind: "finish", recordId: "r1", endTime: at("22:40") };

test("진행을 누르면 저장 전에도 진행 중 기록이 하나 보인다", () => {
  const shown = overlayRecords(DATE, [], [start]);
  assert.equal(shown.length, 1);
  assert.equal(isOngoingRecord(shown[0]), true);
  // 저장된 기록이 도착한 뒤에도 두 개가 되지 않는다.
  assert.equal(overlayRecords(DATE, [record("r1", "21:00")], [start]).length, 1);
});

test("진행이 저장되기 전에 종료를 눌러도 순서대로 보인다", () => {
  const [shown] = overlayRecords(DATE, [], [start, finish]);
  assert.equal(isOngoingRecord(shown), false);
  assert.deepEqual(dropReflectedOps([start, finish], day([])), [start, finish]);
});

test("저장된 기록의 금액과 원본은 건드리지 않는다", () => {
  const saved = [record("r1", "21:00", "21:00", { totalAmount: 50000 })];
  const [shown] = overlayRecords(DATE, saved, [finish]);
  assert.equal(shown.totalAmount, 50000);
  assert.equal(isOngoingRecord(saved[0]), true);
});

test("다른 기기에서 이미 종료한 기록의 시각을 화면이 덮지 않는다", () => {
  const saved = [record("r1", "21:00", "22:10")];
  assert.equal(overlayRecords(DATE, saved, [finish]), saved);
});

test("다른 날짜 화면에는 저장 중 표시가 섞이지 않는다", () => {
  assert.deepEqual(overlayRecords("2026-10-16", [], [start]), []);
  assert.deepEqual(
    overlayOff("2026-10-16", [], {}, [{ key: "c", date: DATE, kind: "off", staffId: "s1", offTime: 1 }]),
    { offStaffIds: [], offTimes: {} },
  );
});

test("퇴근과 복귀는 누른 사람만 바뀐다", () => {
  const off: PendingOp = { key: "c", date: DATE, kind: "off", staffId: "s2", offTime: 5 };
  const back: PendingOp = { key: "d", date: DATE, kind: "return", staffId: "s1" };
  assert.deepEqual(overlayOff(DATE, ["s1"], { s1: 1 }, [off, back]), {
    offStaffIds: ["s2"],
    offTimes: { s2: 5 },
  });
});

function day(records: DispatchRecord[], offStaffIds: string[] = []) {
  return { recordsDate: DATE, records, offDate: DATE, offStaffIds };
}

test("저장된 자료에 나타난 표시는 바로 걷어낸다", () => {
  const remove: PendingOp = { key: "e", date: DATE, kind: "remove", recordId: "r9" };
  const off: PendingOp = { key: "c", date: DATE, kind: "off", staffId: "s2", offTime: 5 };
  const all = [start, finish, remove, off];
  assert.deepEqual(dropReflectedOps(all, day([record("r1", "21:00"), record("r9", "20:00")])), [
    finish,
    remove,
    off,
  ]);
  assert.deepEqual(dropReflectedOps(all, day([record("r1", "21:00", "22:40")], ["s2"])), []);
});

test("날짜를 바꾸는 동안 옛 날짜 자료로 표시를 걷어내지 않는다", () => {
  const ops = [start];
  const stale = { ...day([]), recordsDate: "2026-10-14" };
  assert.equal(dropReflectedOps(ops, stale), ops);
});

test("같은 저장 요청은 같은 문서 ID를 쓴다", () => {
  const id = dispatchDocId("u", DATE, " 박선아 ", at("21:00"), at("21:00"));
  assert.equal(id, dispatchDocId("u", DATE, "박선아", at("21:00"), at("21:00")));
  assert.notEqual(id, dispatchDocId("u", DATE, "박선아", at("21:01"), at("21:01")));
});
