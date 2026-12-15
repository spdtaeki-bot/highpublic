import assert from "node:assert/strict";
import test from "node:test";
import { formatStaffNameComponents } from "./utils.ts";
import {
  collectVoiceAliases,
  interpretVoiceCommand,
  type VoiceContext,
  type VoiceRosterPerson,
} from "./voiceCommand.ts";

function person(
  name: string,
  extra: Partial<Omit<VoiceRosterPerson, "name" | "aliases">> = {},
): VoiceRosterPerson {
  const parts = formatStaffNameComponents(name);
  return {
    name,
    aliases: collectVoiceAliases(name, parts),
    inChoice: false,
    ...extra,
  };
}

function context(
  staff: VoiceRosterPerson[],
  establishments: string[] = ["룸세븐", "홍콩", "리치"],
): VoiceContext {
  return { staff, establishments };
}

const day = context([
  person("하퍼 민주"),
  person("희지"),
  person("은제", { inChoice: true, choiceEstablishment: "리치" }),
]);

test("민주 룸세븐 초이스는 화면 이름의 짧은 이름과 등록 가게로 초이스한다", () => {
  const decision = interpretVoiceCommand("민주 룸세븐 초이스", day);
  assert.equal(decision.ok, true);
  if (!decision.ok) return;
  assert.equal(decision.action, "choice");
  assert.equal(decision.staffName, "하퍼 민주");
  assert.equal(decision.speechName, "민주");
  assert.equal(decision.establishmentName, "룸세븐");
  assert.equal(decision.spoken, "민주, 룸세븐, 초이스 완료");
});

test("가게 이름 띄어쓰기와 말끝 조사는 같은 초이스로 맞춘다", () => {
  const spacedStore = context(day.staff, ["룸 세븐", "홍콩"]);
  const decision = interpretVoiceCommand("민주 룸 세븐 초이스요", spacedStore);
  assert.equal(decision.ok, true);
  if (!decision.ok) return;
  assert.equal(decision.staffName, "하퍼 민주");
  assert.equal(decision.establishmentName, "룸 세븐");
});

test("비슷한 발음의 가게 이름은 등록된 표기로 맞춘다", () => {
  const decision = interpretVoiceCommand("민주 롬세븐 초이스", day);
  assert.equal(decision.ok, true);
  if (!decision.ok) return;
  assert.equal(decision.establishmentName, "룸세븐");
});

test("희지 진행은 초이스 중인 가게로 진행한다", () => {
  const roster = context([
    person("희지", { inChoice: true, choiceEstablishment: "홍콩" }),
  ]);
  const decision = interpretVoiceCommand("희지 진행", roster);
  assert.equal(decision.ok, true);
  if (!decision.ok) return;
  assert.equal(decision.action, "progress");
  assert.equal(decision.staffName, "희지");
  assert.equal(decision.establishmentName, "홍콩");
  assert.equal(decision.spoken, "희지, 홍콩, 진행 완료");
});

test("대기 중인데 가게 없이 진행만 말하면 저장하지 않는다", () => {
  const decision = interpretVoiceCommand("희지 진행", day);
  assert.equal(decision.ok, false);
  if (decision.ok) return;
  assert.equal(decision.spoken, "가게 이름을 말해 주세요");
});

test("은제 튕김과 팅김은 초이스 가게로 튕김한다", () => {
  for (const phrase of ["은제 튕김", "은제 팅김"]) {
    const decision = interpretVoiceCommand(phrase, day);
    assert.equal(decision.ok, true, phrase);
    if (!decision.ok) return;
    assert.equal(decision.action, "bounce-choice");
    assert.equal(decision.staffName, "은제");
    assert.equal(decision.establishmentName, "리치");
    assert.equal(decision.spoken, "은제, 리치, 튕김 완료");
  }
});

test("진행 중인 사람의 튕김은 그 진행 가게를 쓴다", () => {
  const roster = context([
    person("은제", { ongoingEstablishment: "홍콩" }),
  ]);
  const decision = interpretVoiceCommand("은제 튕김", roster);
  assert.equal(decision.ok, true);
  if (!decision.ok) return;
  assert.equal(decision.action, "bounce-ongoing");
  assert.equal(decision.establishmentName, "홍콩");
});

test("대기 중 튕김은 말한 등록 가게가 있을 때만 잡는다", () => {
  const waiting = context([person("은제")]);
  const missing = interpretVoiceCommand("은제 튕김", waiting);
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.match(missing.spoken, /가게/);

  const named = interpretVoiceCommand("은제 홍콩 튕김", waiting);
  assert.equal(named.ok, true);
  if (!named.ok) return;
  assert.equal(named.action, "bounce-new");
  assert.equal(named.establishmentName, "홍콩");
});

test("없는 이름은 저장하지 않고 다시 말하도록 알린다", () => {
  const decision = interpretVoiceCommand("없는사람 룸세븐 초이스", day);
  assert.equal(decision.ok, false);
  if (decision.ok) return;
  assert.match(decision.spoken, /없는사람/);
  assert.match(decision.spoken, /찾지 못했습니다/);
  assert.match(decision.spoken, /다시 말해 주세요/);
});

test("짧은 이름이 두 사람이면 저장하지 않는다", () => {
  const roster = context([person("하퍼 민주"), person("커피 민주"), person("희지")]);
  const ambiguous = interpretVoiceCommand("민주 룸세븐 초이스", roster);
  assert.equal(ambiguous.ok, false);
  if (!ambiguous.ok) {
    assert.match(ambiguous.spoken, /여러 명/);
    assert.match(ambiguous.spoken, /다시 말해 주세요/);
  }

  const full = interpretVoiceCommand("하퍼 민주 룸세븐 초이스", roster);
  assert.equal(full.ok, true);
  if (!full.ok) return;
  assert.equal(full.staffName, "하퍼 민주");
});

test("비슷한 이름이라도 한 사람만 가까우면 그 사람으로 맞춘다", () => {
  const decision = interpretVoiceCommand("민쥬 룸세븐 초이스", day);
  assert.equal(decision.ok, true);
  if (!decision.ok) return;
  assert.equal(decision.staffName, "하퍼 민주");
  assert.equal(decision.speechName, "민주");
});

test("등록되지 않은 가게는 새로 만들지 않는다", () => {
  const decision = interpretVoiceCommand("민주 없는가게 초이스", day);
  assert.equal(decision.ok, false);
  if (decision.ok) return;
  assert.match(decision.spoken, /없는가게/);
  assert.match(decision.spoken, /찾지 못했습니다/);
});

test("가게가 두 곳과 비슷하면 저장하지 않는다", () => {
  const roster = context([person("하퍼 민주")], ["가가점", "가나점"]);
  const decision = interpretVoiceCommand("민주 가아점 초이스", roster);
  assert.equal(decision.ok, false);
  if (decision.ok) return;
  assert.match(decision.spoken, /여러 곳/);
});

test("이미 초이스인 사람은 다시 초이스로 덮어쓰지 않는다", () => {
  const roster = context([
    person("하퍼 민주", { inChoice: true, choiceEstablishment: "홍콩" }),
  ]);
  const decision = interpretVoiceCommand("민주 룸세븐 초이스", roster);
  assert.equal(decision.ok, false);
  if (decision.ok) return;
  assert.match(decision.spoken, /이미 초이스/);
});

const crew = context([
  person("서율"),
  person("윤서"),
  person("김씨"),
]);

test("여러 이름을 쉼표, 띄어쓰기, 연결어로 한 번에 초이스한다", () => {
  const phrases = [
    "서율 윤서 김씨 리치 초이스",
    "서율, 윤서 리치 초이스",
    "서율이랑 윤서 리치 초이스",
    "서율하고 윤서 리치 초이스",
    "서율과 윤서 리치 초이스",
    "윤서와 김씨 리치 초이스",
  ];
  const expected = [
    ["서율", "윤서", "김씨"],
    ["서율", "윤서"],
    ["서율", "윤서"],
    ["서율", "윤서"],
    ["서율", "윤서"],
    ["윤서", "김씨"],
  ];
  phrases.forEach((phrase, index) => {
    const decision = interpretVoiceCommand(phrase, crew);
    assert.equal(decision.ok, true, phrase);
    if (!decision.ok) return;
    assert.equal(decision.action, "choice");
    assert.deepEqual(decision.staffNames, expected[index]);
    assert.equal(decision.establishmentName, "리치");
    assert.equal(
      decision.spoken,
      `${expected[index].join(", ")}, 리치, 초이스 완료`,
    );
  });
});

test("이름 끝 조사는 떼고, 동작 앞의 단어는 가게로 본다", () => {
  const decision = interpretVoiceCommand("서율이 윤서는 리치 초이스", crew);
  assert.equal(decision.ok, true);
  if (!decision.ok) return;
  assert.deepEqual(decision.staffNames, ["서율", "윤서"]);
  assert.equal(decision.establishmentName, "리치");
});

test("같은 사람을 두 번 말하면 한 번만 남긴다", () => {
  const decision = interpretVoiceCommand("서율 서율 윤서 리치 초이스", crew);
  assert.equal(decision.ok, true);
  if (!decision.ok) return;
  assert.deepEqual(decision.staffNames, ["서율", "윤서"]);
});

test("여러 명 중 한 명이라도 없거나 애매하면 아무도 저장하지 않는다", () => {
  const missing = interpretVoiceCommand("서율 없는사람 리치 초이스", crew);
  assert.equal(missing.ok, false);
  if (!missing.ok) {
    assert.match(missing.spoken, /없는사람/);
    assert.match(missing.spoken, /다시 말해 주세요/);
  }

  const ambiguousRoster = context([
    person("서율"),
    person("하퍼 민주"),
    person("커피 민주"),
  ]);
  const ambiguous = interpretVoiceCommand("서율 민주 리치 초이스", ambiguousRoster);
  assert.equal(ambiguous.ok, false);
  if (!ambiguous.ok) assert.match(ambiguous.spoken, /민주/);
});

test("이미 초이스인 사람이 섞이면 초이스를 저장하지 않는다", () => {
  const roster = context([
    person("서율", { inChoice: true, choiceEstablishment: "홍콩" }),
    person("윤서"),
  ]);
  const decision = interpretVoiceCommand("서율 윤서 리치 초이스", roster);
  assert.equal(decision.ok, false);
  if (decision.ok) return;
  assert.match(decision.spoken, /서율/);
  assert.match(decision.spoken, /이미 초이스/);
});

test("초이스 취소는 취소라고 말할 때만 하고, 초이스가 아닌 사람이 섞이면 아무도 취소하지 않는다", () => {
  const roster = context([
    person("서율", { inChoice: true, choiceEstablishment: "리치" }),
    person("윤서", { inChoice: true, choiceEstablishment: "리치" }),
    person("김씨"),
  ]);
  const cancelled = interpretVoiceCommand("서율 윤서 초이스 취소", roster);
  assert.equal(cancelled.ok, true);
  if (cancelled.ok) {
    assert.equal(cancelled.action, "cancel-choice");
    assert.deepEqual(cancelled.staffNames, ["서율", "윤서"]);
    assert.equal(cancelled.spoken, "서율, 윤서, 초이스 취소 완료");
  }

  const mixed = interpretVoiceCommand("서율 김씨 초이스 취소", roster);
  assert.equal(mixed.ok, false);
  if (!mixed.ok) assert.match(mixed.spoken, /김씨/);

  const stillChoice = interpretVoiceCommand("서율 리치 초이스", roster);
  assert.equal(stillChoice.ok, false);
  if (!stillChoice.ok) assert.match(stillChoice.spoken, /이미 초이스/);
});

test("대기 중인 사람은 가게를 말하면 초이스 없이 진행한다", () => {
  const one = interpretVoiceCommand("민주 룸세븐 진행", day);
  assert.equal(one.ok, true);
  if (one.ok) {
    assert.equal(one.action, "progress-direct");
    assert.equal(one.staffName, "하퍼 민주");
    assert.equal(one.establishmentName, "룸세븐");
    assert.equal(one.spoken, "민주, 룸세븐, 진행 완료");
  }

  const many = interpretVoiceCommand("서율 윤서 리치 진행", crew);
  assert.equal(many.ok, true);
  if (many.ok) {
    assert.equal(many.action, "progress-direct");
    assert.deepEqual(many.staffNames, ["서율", "윤서"]);
    assert.equal(many.establishmentName, "리치");
    assert.equal(many.spoken, "서율, 윤서, 리치, 진행 완료");
  }

  const timed = interpretVoiceCommand("서율 윤서 10시 20분 리치 진행", crew);
  assert.equal(timed.ok, true);
  if (timed.ok) {
    assert.equal(timed.action, "progress-direct");
    assert.equal(timed.time, "10:20");
    assert.equal(timed.spoken, "서율, 윤서, 리치, 진행 완료");
  }

  const chosen = context([
    person("희지", { inChoice: true, choiceEstablishment: "홍콩" }),
  ]);
  const wrongStore = interpretVoiceCommand("희지 룸세븐 진행", chosen);
  assert.equal(wrongStore.ok, false);
  if (!wrongStore.ok) {
    assert.match(wrongStore.spoken, /홍콩/);
    assert.match(wrongStore.spoken, /룸세븐/);
  }

  const sameStore = interpretVoiceCommand("희지 홍콩 진행", chosen);
  assert.equal(sameStore.ok, true);
  if (sameStore.ok) {
    assert.equal(sameStore.action, "progress");
    assert.equal(sameStore.establishmentName, "홍콩");
  }

  const mixed = context([
    person("서율", { inChoice: true, choiceEstablishment: "리치" }),
    person("윤서"),
  ]);
  const blocked = interpretVoiceCommand("서율 윤서 리치 진행", mixed);
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.match(blocked.spoken, /같이 진행할 수 없습니다/);
});

test("여러 명 진행은 모두 초이스이고 가게가 같을 때만 한다", () => {
  const ready = context([
    person("서율", { inChoice: true, choiceEstablishment: "리치" }),
    person("윤서", { inChoice: true, choiceEstablishment: "리치" }),
  ]);
  const decision = interpretVoiceCommand("서율 윤서 진행", ready);
  assert.equal(decision.ok, true);
  if (decision.ok) {
    assert.equal(decision.action, "progress");
    assert.deepEqual(decision.staffNames, ["서율", "윤서"]);
    assert.equal(decision.establishmentName, "리치");
    assert.equal(decision.spoken, "서율, 윤서, 리치, 진행 완료");
  }

  const mixed = context([
    person("서율", { inChoice: true, choiceEstablishment: "리치" }),
    person("윤서"),
  ]);
  const blocked = interpretVoiceCommand("서율 윤서 진행", mixed);
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.match(blocked.spoken, /윤서/);

  const differentStores = context([
    person("서율", { inChoice: true, choiceEstablishment: "리치" }),
    person("윤서", { inChoice: true, choiceEstablishment: "홍콩" }),
  ]);
  const mismatch = interpretVoiceCommand("서율 윤서 진행", differentStores);
  assert.equal(mismatch.ok, false);
  if (!mismatch.ok) assert.match(mismatch.spoken, /가게/);
});

test("여러 명 튕김은 상태가 같아야 하고, 대기 중이면 가게가 있어야 한다", () => {
  const chosen = context([
    person("서율", { inChoice: true, choiceEstablishment: "홍콩" }),
    person("윤서", { inChoice: true, choiceEstablishment: "홍콩" }),
  ]);
  const fromChoice = interpretVoiceCommand("서율 윤서 튕김", chosen);
  assert.equal(fromChoice.ok, true);
  if (fromChoice.ok) {
    assert.equal(fromChoice.action, "bounce-choice");
    assert.equal(fromChoice.establishmentName, "홍콩");
    assert.equal(fromChoice.spoken, "서율, 윤서, 홍콩, 튕김 완료");
  }

  const typed = interpretVoiceCommand("서율 팅김", chosen);
  assert.equal(typed.ok, true);

  const mixed = context([
    person("서율", { inChoice: true, choiceEstablishment: "홍콩" }),
    person("윤서"),
  ]);
  const blocked = interpretVoiceCommand("서율 윤서 튕김", mixed);
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.match(blocked.spoken, /같은 상태/);

  const waiting = interpretVoiceCommand("서율 윤서 튕김", crew);
  assert.equal(waiting.ok, false);
  if (!waiting.ok) assert.match(waiting.spoken, /가게/);

  const named = interpretVoiceCommand("서율 윤서 리치 튕김", crew);
  assert.equal(named.ok, true);
  if (named.ok) {
    assert.equal(named.action, "bounce-new");
    assert.deepEqual(named.staffNames, ["서율", "윤서"]);
    assert.equal(named.establishmentName, "리치");
  }

  const ongoing = context([
    person("서율", { ongoingEstablishment: "홍콩" }),
    person("윤서", { ongoingEstablishment: "리치" }),
  ]);
  const fromOngoing = interpretVoiceCommand("서율 윤서 튕김", ongoing);
  assert.equal(fromOngoing.ok, true);
  if (fromOngoing.ok) {
    assert.equal(fromOngoing.action, "bounce-ongoing");
    assert.deepEqual(fromOngoing.staffNames, ["서율", "윤서"]);
  }
});

test("말한 시각은 초이스와 종료에 쓰고, 없으면 시각을 비워 둔다", () => {
  const atTen = interpretVoiceCommand("서율 윤서 10시 20분 리치 초이스", crew);
  assert.equal(atTen.ok, true);
  if (atTen.ok) {
    assert.equal(atTen.time, "10:20");
    assert.deepEqual(atTen.staffNames, ["서율", "윤서"]);
    assert.equal(atTen.establishmentName, "리치");
  }

  const evening = interpretVoiceCommand("서율 오후 10시 리치 초이스", crew);
  assert.equal(evening.ok, true);
  if (evening.ok) assert.equal(evening.time, "22:00");

  const ongoing = context([
    person("서율", { ongoingEstablishment: "리치" }),
    person("윤서", { ongoingEstablishment: "리치" }),
  ]);
  const finished = interpretVoiceCommand("서율 윤서 10시 20분 종료", ongoing);
  assert.equal(finished.ok, true);
  if (finished.ok) {
    assert.equal(finished.action, "finish");
    assert.equal(finished.time, "10:20");
    assert.equal(finished.spoken, "서율, 윤서, 종료 완료");
  }

  const plain = interpretVoiceCommand("서율 진행끝", ongoing);
  assert.equal(plain.ok, true);
  if (plain.ok) {
    assert.equal(plain.action, "finish");
    assert.equal(plain.time, undefined);
  }

  const notOngoing = interpretVoiceCommand("서율 윤서 종료", crew);
  assert.equal(notOngoing.ok, false);
  if (!notOngoing.ok) assert.match(notOngoing.spoken, /진행 중/);
});

test("짧은 튕김 말과 오인식도 튕김으로 듣고 완료라고 안내한다", () => {
  const chosen = context([
    person("서율", { inChoice: true, choiceEstablishment: "홍콩" }),
    person("윤서", { inChoice: true, choiceEstablishment: "홍콩" }),
    person("은제", { inChoice: true, choiceEstablishment: "리치" }),
  ]);
  for (const phrase of ["서율 윤서 팅", "서율 윤서 튕", "서율 윤서 팅김", "서율 윤서 팅겼", "서율 윤서 튕겼"]) {
    const decision = interpretVoiceCommand(phrase, chosen);
    assert.equal(decision.ok, true, phrase);
    if (!decision.ok) return;
    assert.equal(decision.action, "bounce-choice");
    assert.deepEqual(decision.staffNames, ["서율", "윤서"]);
    assert.equal(decision.spoken, "서율, 윤서, 홍콩, 튕김 완료");
  }

  for (const phrase of ["은제 튕", "은제 티니", "은제 딩", "은제 띵"]) {
    const decision = interpretVoiceCommand(phrase, chosen);
    assert.equal(decision.ok, true, phrase);
    if (!decision.ok) return;
    assert.equal(decision.action, "bounce-choice");
    assert.equal(decision.staffName, "은제");
    assert.equal(decision.spoken, "은제, 리치, 튕김 완료");
  }

  const waiting = interpretVoiceCommand("서율 리치 팅", crew);
  assert.equal(waiting.ok, true);
  if (waiting.ok) {
    assert.equal(waiting.action, "bounce-new");
    assert.equal(waiting.staffName, "서율");
    assert.equal(waiting.establishmentName, "리치");
    assert.equal(waiting.spoken, "서율, 리치, 튕김 완료");
  }
});

test("끝, 끝남, 끝났어, 진행끝, 종료는 모두 종료다", () => {
  const ongoing = context([
    person("서율", { ongoingEstablishment: "리치" }),
    person("윤서", { ongoingEstablishment: "리치" }),
  ]);
  for (const phrase of ["서율 끝", "서율 끝남", "서율 끝났어", "서율 진행끝", "서율 종료"]) {
    const decision = interpretVoiceCommand(phrase, ongoing);
    assert.equal(decision.ok, true, phrase);
    if (!decision.ok) return;
    assert.equal(decision.action, "finish");
    assert.equal(decision.staffName, "서율");
    assert.equal(decision.spoken, "서율, 종료 완료");
  }

  const timed = interpretVoiceCommand("서율 윤서 10시 20분 끝", ongoing);
  assert.equal(timed.ok, true);
  if (timed.ok) {
    assert.equal(timed.action, "finish");
    assert.equal(timed.time, "10:20");
    assert.deepEqual(timed.staffNames, ["서율", "윤서"]);
    assert.equal(timed.spoken, "서율, 윤서, 종료 완료");
  }
});

test("짧은 동작이 사람이나 가게 이름이면 저장하지 않는다", () => {
  const named = context([person("서율"), person("팅"), person("김팅")]);
  const personClash = interpretVoiceCommand("서율 팅", named);
  assert.equal(personClash.ok, false);
  if (!personClash.ok) assert.match(personClash.spoken, /겹칩니다/);

  const glued = interpretVoiceCommand("김팅", named);
  assert.equal(glued.ok, false);
  if (!glued.ok) assert.match(glued.spoken, /겹칩니다/);

  const blocked = interpretVoiceCommand(
    "서율 끝",
    context([person("서율", { ongoingEstablishment: "리치" })], ["룸세븐", "홍콩", "리치", "끝"]),
  );
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.match(blocked.spoken, /겹칩니다/);

  const stillChoice = interpretVoiceCommand("김팅 룸세븐 초이스", named);
  assert.equal(stillChoice.ok, true);
  if (stillChoice.ok) {
    assert.equal(stillChoice.action, "choice");
    assert.equal(stillChoice.staffName, "김팅");
    assert.equal(stillChoice.establishmentName, "룸세븐");
  }
});

test("퇴근과 복귀는 모두 그 상태일 때만 한다", () => {
  const working = context([person("서율"), person("윤서", { off: true })]);
  const off = interpretVoiceCommand("서율 윤서 퇴근", working);
  assert.equal(off.ok, false);
  if (!off.ok) assert.match(off.spoken, /윤서/);

  const ready = interpretVoiceCommand("서율 퇴근", crew);
  assert.equal(ready.ok, true);
  if (ready.ok) {
    assert.equal(ready.action, "off");
    assert.equal(ready.spoken, "서율, 퇴근 완료");
  }

  const away = context([person("서율", { off: true }), person("윤서", { off: true })]);
  const back = interpretVoiceCommand("서율 윤서 복귀", away);
  assert.equal(back.ok, true);
  if (back.ok) {
    assert.equal(back.action, "return");
    assert.deepEqual(back.staffNames, ["서율", "윤서"]);
  }

  const stillWorking = interpretVoiceCommand("서율 복귀", crew);
  assert.equal(stillWorking.ok, false);
  if (!stillWorking.ok) assert.match(stillWorking.spoken, /퇴근/);
});
