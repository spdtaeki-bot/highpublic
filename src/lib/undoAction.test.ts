import assert from "node:assert/strict";
import test from "node:test";
import type { DispatchRecord } from "../types.ts";
import {
  captureGuard,
  isUndoPhrase,
  summarizeNames,
  undoBlockedReason,
  type UndoItem,
} from "./undoAction.ts";

const at = (time: string) => new Date(`2026-10-15T${time}:00`);
const base = {
  staffName: "박선아",
  establishmentName: "홍콩",
  systemType: "TABLE",
  paymentMethod: "UNPAID",
  startTime: at("21:00"),
  endTime: at("22:40"),
};
const finish: UndoItem = {
  kind: "finish",
  name: "박선아",
  recordId: "r1",
  startMs: at("21:00").getTime(),
  endMs: at("22:40").getTime(),
  guard: captureGuard({ ...base, endTime: at("21:00") }),
};
const other = (start: string, end: string) =>
  ({ startTime: at(start), endTime: at(end) }) as DispatchRecord;

test("내가 종료한 그대로면 되돌린다", () => {
  assert.equal(undoBlockedReason(finish, { record: base, others: [] }), null);
  // 비어 있는 값과 없는 값은 같은 것으로 본다.
  assert.equal(
    undoBlockedReason(finish, { record: { ...base, tip: 0, isStaffPaid: false }, others: [] }),
    null,
  );
  assert.equal(undoBlockedReason(finish, { record: base, others: [other("19:00", "20:30")] }), null);
});

test("다른 기기에서 고친 종료 기록은 되돌리지 않는다", () => {
  const blocked = (record: object | undefined, others: DispatchRecord[] = []) =>
    undoBlockedReason(finish, { record, others });
  assert.match(blocked(undefined)!, /지워졌습니다/);
  assert.match(blocked({ ...base, endTime: at("22:50") })!, /시간이 바뀌었습니다/);
  assert.match(blocked({ ...base, paymentMethod: "CASH" })!, /수정됐습니다/);
  assert.match(blocked({ ...base, isStaffPaid: true })!, /수정됐습니다/);
  assert.match(blocked({ ...base, collectionHistory: [{}] })!, /수정됐습니다/);
  assert.match(blocked(base, [other("22:45", "22:45")])!, /겹치는 다른 기록/);
  assert.match(blocked(base, [other("22:45", "23:30")])!, /겹치는 다른 기록/);
});

test("종료한 뒤 새 초이스가 들어갔으면 되돌리지 않는다", () => {
  const attendance = { activeChoices: { 박선아: { establishmentName: "리치" } } };
  assert.match(undoBlockedReason(finish, { record: base, others: [], attendance })!, /새 초이스/);
  assert.equal(
    undoBlockedReason({ ...finish, hadChoice: true }, { record: base, others: [], attendance }),
    null,
  );
});

test("진행은 아직 진행 중이고 그대로일 때만 되돌린다", () => {
  const progress: UndoItem = {
    kind: "progress",
    name: "박선아",
    recordId: "r1",
    startMs: at("21:00").getTime(),
    guard: captureGuard(base),
  };
  assert.equal(
    undoBlockedReason(progress, { record: { ...base, endTime: at("21:00") }, others: [] }),
    null,
  );
  assert.match(undoBlockedReason(progress, { record: base, others: [] })!, /시간이 바뀌었습니다/);
});

test("튕김은 그사이 다른 진행이 없을 때만 되돌린다", () => {
  const bounce: UndoItem = {
    kind: "bounce",
    name: "박선아",
    bounceId: "b1",
    establishmentName: "홍콩",
    time: "21:00",
  };
  const saved = { establishmentName: "홍콩", time: "21:00" };
  assert.equal(undoBlockedReason(bounce, { bounce: saved, others: [] }), null);
  assert.match(undoBlockedReason(bounce, { others: [] })!, /이미 지워졌습니다/);
  assert.match(
    undoBlockedReason(bounce, { bounce: { ...saved, time: "21:30" }, others: [] })!,
    /바뀌었습니다/,
  );
  assert.match(
    undoBlockedReason(bounce, { bounce: saved, others: [other("22:00", "22:00")] })!,
    /다른 진행/,
  );
  const removed = { ...bounce, removed: { id: "r1", data: { ...base, endTime: at("21:00") } } };
  assert.equal(undoBlockedReason(removed, { bounce: saved, others: [] }), null);
  assert.match(
    undoBlockedReason(removed, { bounce: saved, others: [], record: base })!,
    /다시 생겼습니다/,
  );
});

test("퇴근은 내가 넣은 퇴근 시각 그대로일 때만 되돌린다", () => {
  const off: UndoItem = { kind: "off", name: "박선아", staffId: "s1", offMs: at("23:00").getTime() };
  const attendance = { offStaffIds: ["s1"], offTimes: { s1: at("23:00") } };
  assert.equal(undoBlockedReason(off, { attendance, others: [] }), null);
  assert.match(undoBlockedReason(off, { attendance: {}, others: [] })!, /이미 복귀/);
  assert.match(
    undoBlockedReason(off, { attendance: { ...attendance, offTimes: { s1: at("23:10") } }, others: [] })!,
    /바뀌었습니다/,
  );
});

test("방금 한 일을 되돌리라는 말만 알아듣는다", () => {
  for (const text of [
    "방금 거 취소",
    "방금 것 취소해 줘",
    "방금 취소",
    "아까 거 취소",
    "좀 전 거 취소",
    "방금 한 거 취소해",
    "되돌리기",
    "되돌려 줘",
    "방금 거 되돌려 줘",
    "취소해 줘 방금 거",
  ]) {
    assert.equal(isUndoPhrase(text), true, text);
  }
  for (const text of ["취소", "박선아 초이스 취소", "선아 홍콩 초이스", "박선아 종료", "방금 선아 종료"]) {
    assert.equal(isUndoPhrase(text), false, text);
  }
});

test("여러 명은 첫 이름과 나머지 인원으로 줄인다", () => {
  assert.equal(summarizeNames(["박선아"]), "박선아");
  assert.equal(summarizeNames(["박선아", "김태강", "최정우"]), "박선아 외 2명");
});
