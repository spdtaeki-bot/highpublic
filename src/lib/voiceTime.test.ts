import assert from "node:assert/strict";
import test from "node:test";
import {
  businessMinutes,
  checkFinishTime,
  formatSpokenTime,
  formatWorkLength,
  resolveSpokenTime,
  type VoiceClock,
} from "./voiceTime";

const at = (now: string): VoiceClock => ({ now, isCurrentBusinessDay: true });

test("오전/오후 없는 시각은 저녁 6시부터 새벽까지의 시각으로 읽는다", () => {
  const cases: [hour: number, time: string][] = [
    [6, "18:20"],
    [7, "19:20"],
    [9, "21:20"],
    [10, "22:20"],
    [11, "23:20"],
    [12, "00:20"],
    [1, "01:20"],
    [2, "02:20"],
    [5, "05:20"],
  ];
  for (const [hour, time] of cases) {
    assert.equal(resolveSpokenTime({ hour, minute: 20 })?.time, time, `${hour}시`);
    assert.equal(resolveSpokenTime({ hour, minute: 20, clock: at("23:00") })?.time, time, `${hour}시`);
  }
});

test("오전/오후와 24시간제는 지금 시각과 상관없이 그대로 따른다", () => {
  const cases: [meridiem: string | undefined, hour: number, is24Hour: boolean, time: string][] = [
    ["오전", 10, false, "10:00"],
    ["오전", 12, false, "00:00"],
    ["오후", 2, false, "14:00"],
    ["오후", 12, false, "12:00"],
    ["오후", 10, false, "22:00"],
    [undefined, 22, false, "22:00"],
    [undefined, 13, false, "13:00"],
    [undefined, 0, false, "00:00"],
    [undefined, 24, false, "00:00"],
    [undefined, 10, true, "10:00"],
  ];
  for (const [meridiem, hour, is24Hour, time] of cases) {
    for (const now of ["02:00", "10:10", "22:30"]) {
      const resolved = resolveSpokenTime({ meridiem, hour, minute: 0, is24Hour, clock: at(now) });
      assert.deepEqual(resolved, { time }, `${meridiem ?? ""} ${hour}시, 지금 ${now}`);
    }
  }
});

test("밤, 새벽, 저녁 같은 말을 시각에 맞춘다", () => {
  const cases: [meridiem: string, hour: number, time: string][] = [
    ["밤", 10, "22:00"],
    ["밤", 12, "00:00"],
    ["밤", 1, "01:00"],
    ["저녁", 6, "18:00"],
    ["새벽", 2, "02:00"],
    ["새벽", 12, "00:00"],
    ["아침", 7, "07:00"],
    ["낮", 12, "12:00"],
    ["낮", 2, "14:00"],
  ];
  for (const [meridiem, hour, time] of cases) {
    assert.equal(resolveSpokenTime({ meridiem, hour, minute: 0 })?.time, time, `${meridiem} ${hour}시`);
  }
});

test("아침까지 영업한 날 방금 지난 시각은 아침으로 읽는다", () => {
  assert.equal(resolveSpokenTime({ hour: 6, minute: 0, clock: at("06:05") })?.time, "06:00");
  assert.equal(resolveSpokenTime({ hour: 7, minute: 30, clock: at("07:20") })?.time, "07:30");
  // 새벽에 전날 저녁 시각을 말한 것은 저녁 그대로다.
  assert.equal(resolveSpokenTime({ hour: 11, minute: 0, clock: at("02:00") })?.time, "23:00");
  assert.equal(resolveSpokenTime({ hour: 6, minute: 30, clock: at("18:40") })?.time, "18:30");
  // 지난 날짜를 보고 있으면 지금 시각을 쓰지 않는다.
  assert.equal(
    resolveSpokenTime({ hour: 6, minute: 0, clock: { now: "06:05", isCurrentBusinessDay: false } })?.time,
    "18:00",
  );
});

test("없는 시각은 읽지 않는다", () => {
  assert.equal(resolveSpokenTime({ hour: 25, minute: 0 }), null);
  assert.equal(resolveSpokenTime({ hour: 10, minute: 60 }), null);
});

test("영업일 기준으로 자정 이후를 저녁보다 뒤로 센다", () => {
  assert.ok(businessMinutes("00:10") > businessMinutes("23:50"));
  assert.ok(businessMinutes("02:00") > businessMinutes("18:00"));
  assert.equal(businessMinutes("00:10") - businessMinutes("23:50"), 20);
});

test("시각과 근무 길이를 헷갈리지 않게 읽는다", () => {
  assert.equal(formatSpokenTime("22:40"), "밤 10시 40분");
  assert.equal(formatSpokenTime("00:00"), "밤 12시");
  assert.equal(formatSpokenTime("02:00"), "새벽 2시");
  assert.equal(formatSpokenTime("12:00"), "낮 12시");
  assert.equal(formatSpokenTime("18:05"), "저녁 6시 5분");
  assert.equal(formatWorkLength(45), "45분");
  assert.equal(formatWorkLength(540), "9시간");
  assert.equal(formatWorkLength(730), "12시간 10분");
});

test("종료 시각을 시작 시각과 맞춰 본다", () => {
  assert.deepEqual(
    checkFinishTime({ time: "02:00", alternate: "14:00" }, ["23:30"], at("02:01")),
    { status: "ok", time: "02:00" },
  );
  assert.deepEqual(
    checkFinishTime({ time: "22:00", alternate: "10:00" }, ["22:30"], at("22:40")),
    { status: "before-start", time: "22:00", startTime: "22:30" },
  );
  // 저녁으로 읽으면 시작보다 이르지만 아침으로는 맞는 경우
  assert.deepEqual(
    checkFinishTime({ time: "18:30", alternate: "06:30" }, ["01:00"], at("10:00")),
    { status: "ok", time: "06:30" },
  );
  assert.deepEqual(checkFinishTime(undefined, ["20:00"], at("04:30")), {
    status: "too-long",
    time: undefined,
    startTime: "20:00",
    minutes: 510,
  });
  // 여러 명이면 가장 늦은 시작보다 늦어야 하고, 길이는 가장 이른 시작으로 잰다.
  assert.equal(checkFinishTime({ time: "22:30" }, ["20:00", "22:40"], at("22:50")).status, "before-start");
  assert.equal(checkFinishTime({ time: "04:00" }, ["19:00", "02:40"], at("04:00")).status, "too-long");
  assert.equal(checkFinishTime(undefined, ["22:40"], at("22:40")).status, "before-start");
  assert.deepEqual(checkFinishTime({ time: "22:10" }, [], at("22:40")), { status: "ok", time: "22:10" });
});
