import assert from "node:assert/strict";
import test from "node:test";
import type { BouncedRecord, DispatchRecord } from "../types";
import { pickEstablishments, recentEstablishments } from "./recentEstablishments";

const DATE = "2026-10-15";

function dispatch(establishmentName: string, start: Date, date = DATE): DispatchRecord {
  return { establishmentName, date, startTime: start, endTime: start } as DispatchRecord;
}

function bounce(establishmentName: string, time: string, date = DATE): BouncedRecord {
  return { establishmentName, time, date } as BouncedRecord;
}

test("오늘 쓴 가게를 최근 순으로 놓고 자정 이후를 저녁보다 최근으로 본다", () => {
  const recent = recentEstablishments({
    date: DATE,
    records: [
      dispatch("리치", new Date(2026, 9, 15, 20, 0)),
      dispatch("홍콩", new Date(2026, 9, 16, 1, 10)),
      dispatch("어제가게", new Date(2026, 9, 14, 23, 0), "2026-10-14"),
    ],
    bouncedRecords: [bounce("미술관", "23:30"), bounce("리치", "21:00")],
    activeChoices: { 서율: { establishmentName: "달밤", choiceTime: "01:20" } },
  });
  assert.deepEqual(recent, ["달밤", "홍콩", "미술관", "리치"]);
});

test("오늘 쓴 가게가 먼저 나오고 나머지는 원래 순서를 지킨다", () => {
  assert.deepEqual(pickEstablishments(["가", "나", "다", "나"], ["다"]), {
    recent: ["다"],
    others: ["가", "나"],
  });
  assert.deepEqual(pickEstablishments(["홍콩", "홍대", "리치"], ["홍대"], "홍"), {
    recent: ["홍대"],
    others: ["홍콩"],
  });
  // 가게 목록에 등록되지 않은 가게도 오늘 썼으면 고를 수 있다.
  assert.deepEqual(pickEstablishments([], ["새가게"]).recent, ["새가게"]);
});
