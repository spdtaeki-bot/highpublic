import assert from "node:assert/strict";
import test from "node:test";
import { formatStaffNameComponents } from "./utils.ts";
import { pronunciationDistance } from "./voicePronounce.ts";
import {
  applyNameClarification,
  classifyVoiceReply,
  classifyVoiceReplies,
  collectVoiceAliases,
  interpretVoiceCommand,
  interpretVoiceHearings,
  VOICE_CAPTION_RESULT_MS,
  VOICE_CAPTION_WAITING_MS,
  type VoiceContext,
  type VoiceRosterPerson,
  isReplyEcho,
  speechTailWait,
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

test("짧은 이름이 두 사람이면 누구인지 묻고 저장하지 않는다", () => {
  const roster = context([person("하퍼 민주"), person("커피 민주"), person("희지")]);
  const ambiguous = interpretVoiceCommand("민주 룸세븐 초이스", roster);
  assert.equal(ambiguous.ok, false);
  if (!ambiguous.ok) {
    assert.match(ambiguous.spoken, /하퍼 민주/);
    assert.match(ambiguous.spoken, /커피 민주/);
    assert.match(ambiguous.spoken, /누구입니까/);
    assert.equal(ambiguous.clarify?.spokenStore, "룸세븐");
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
    assert.equal(timed.time, "22:20");
    assert.equal(timed.spoken, "서율, 윤서, 리치, 밤 10시 20분 진행 완료");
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
    assert.equal(atTen.time, "22:20");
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
    assert.equal(finished.time, "22:20");
    assert.equal(finished.spoken, "서율, 윤서, 밤 10시 20분 종료 완료");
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
    assert.equal(timed.time, "22:20");
    assert.deepEqual(timed.staffNames, ["서율", "윤서"]);
    assert.equal(timed.spoken, "서율, 윤서, 밤 10시 20분 종료 완료");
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

test("팀으로 들려도 튕김으로 읽고, 정확히 말하면 바로 저장한다", () => {
  const fuzzy = interpretVoiceCommand("은제 팀", day);
  assert.equal(fuzzy.ok, true);
  if (!fuzzy.ok) return;
  assert.equal(fuzzy.action, "bounce-choice");
  assert.equal(fuzzy.staffName, "은제");
  assert.equal(fuzzy.spoken, "은제, 리치, 튕김 완료");
  assert.equal(fuzzy.confident, false);
  assert.equal(fuzzy.question, "은제, 리치, 튕김 맞습니까?");

  const exact = interpretVoiceCommand("은제 튕김", day);
  assert.equal(exact.ok, true);
  if (exact.ok) assert.equal(exact.confident, true);

  const clash = interpretVoiceCommand("은제 팀", context([...day.staff, person("팀")]));
  assert.equal(clash.ok, false);
  if (!clash.ok) assert.match(clash.spoken, /겹칩니다/);
});

test("끈으로 들려도 종료로 읽고 확인을 묻는다", () => {
  const ongoing = context([person("서율", { ongoingEstablishment: "리치" })]);
  const decision = interpretVoiceCommand("서율 끈", ongoing);
  assert.equal(decision.ok, true);
  if (!decision.ok) return;
  assert.equal(decision.action, "finish");
  assert.equal(decision.spoken, "서율, 종료 완료");
  assert.equal(decision.confident, false);
  assert.equal(decision.question, "서율, 종료 맞습니까?");

  const exact = interpretVoiceCommand("서율 종료", ongoing);
  assert.equal(exact.ok, true);
  if (exact.ok) assert.equal(exact.confident, true);
});

test("이름 한 글자가 틀리면 가까운 한 사람으로 확인하고, 둘이 비슷하면 누구인지 묻는다", () => {
  const one = interpretVoiceCommand("서울 룸세븐 초이스", context([person("서율")]));
  assert.equal(one.ok, true);
  if (!one.ok) return;
  assert.equal(one.staffName, "서율");
  assert.equal(one.confident, false);
  assert.equal(one.question, "서율, 룸세븐, 초이스 맞습니까?");

  const two = interpretVoiceCommand("서유 룸세븐 초이스", context([person("서율"), person("서윤")]));
  assert.equal(two.ok, false);
  if (two.ok) return;
  assert.equal(two.spoken, "서율과 서윤 중 누구입니까?");
  assert.equal(two.clarify?.options.length, 2);
});

test("확인 질문에는 응이면 그대로 두고, 이름만 고르면 나머지 명령을 저장한다", () => {
  assert.equal(classifyVoiceReply("응"), "yes");
  assert.equal(classifyVoiceReply("네"), "yes");
  assert.equal(classifyVoiceReply("어"), "yes");
  assert.equal(classifyVoiceReply("맞아"), "yes");
  assert.equal(classifyVoiceReply("ㅇㅇ"), "yes");
  assert.equal(classifyVoiceReply("오케이"), "yes");
  assert.equal(classifyVoiceReply("아니"), "no");
  assert.equal(classifyVoiceReply("아니야"), "no");
  assert.equal(classifyVoiceReply("취소"), "no");
  assert.equal(classifyVoiceReply("은제 튕김"), "other");

  for (const phrase of [
    "어, 맞아",
    "어 맞아",
    "어맞아",
    "응 맞아",
    "네 맞아요",
    "맞아요",
    "맞습니다",
    "그래",
    "그래 맞아",
    "오케이",
    "오케",
    "ok",
    "예",
    "언",
    "엉",
    "답다",
    "해",
    "저장",
    "진행해",
    "어매아",
    "어 매아",
    "어말아",
    "오맞아",
    "매아",
    "맞다",
  ]) {
    assert.equal(classifyVoiceReply(phrase), "yes", phrase);
  }
  for (const phrase of ["아니", "아니야", "틀려", "취소", "노", "싫어", "아뇨"]) {
    assert.equal(classifyVoiceReply(phrase), "no", phrase);
  }
  assert.equal(classifyVoiceReply("아니 맞아"), "ambiguous");
  assert.equal(classifyVoiceReply("아연 어우동 팅"), "other");
  assert.equal(classifyVoiceReplies(["어,", "어 맞아"]), "yes");
  assert.equal(classifyVoiceReplies(["아니", "맞아"]), "ambiguous");

  const recovered = interpretVoiceHearings(["은제 팀", "은제 튕김"], day);
  assert.equal(recovered.ok, true);
  if (recovered.ok) {
    assert.equal(recovered.confident, true);
    assert.equal(recovered.action, "bounce-choice");
    assert.equal(recovered.spoken, "은제, 리치, 튕김 완료");
  }

  const stillFuzzy = interpretVoiceHearings(["은제 팀", "은제 팁"], day);
  assert.equal(stillFuzzy.ok, true);
  if (stillFuzzy.ok) {
    assert.equal(stillFuzzy.confident, false);
    assert.equal(stillFuzzy.question, "은제, 리치, 튕김 맞습니까?");
  }

  const roster = context([person("서율"), person("서윤")]);
  const asked = interpretVoiceCommand("서유 룸세븐 초이스", roster);
  assert.equal(asked.ok, false);
  if (asked.ok || !asked.clarify) return;
  const picked = applyNameClarification("서윤", asked.clarify, roster);
  assert.equal(picked?.ok, true);
  if (picked?.ok) {
    assert.equal(picked.staffName, "서윤");
    assert.equal(picked.action, "choice");
    assert.equal(picked.establishmentName, "룸세븐");
    assert.equal(picked.confident, true);
    assert.equal(picked.spoken, "서윤, 룸세븐, 초이스 완료");
  }
  assert.equal(applyNameClarification("아니", asked.clarify, roster), null);
  assert.equal(applyNameClarification("취소", asked.clarify, roster), null);
});

test("진행, 초이스, 퇴근, 복귀의 흔한 오인식도 같은 동작으로 읽는다", () => {
  const waiting = context([person("서율")]);
  const progress = interpretVoiceCommand("서율 룸세븐 징행", waiting);
  assert.equal(progress.ok, true);
  if (progress.ok) {
    assert.equal(progress.action, "progress-direct");
    assert.equal(progress.confident, false);
    assert.equal(progress.question, "서율, 룸세븐, 진행 맞습니까?");
  }

  const choice = interpretVoiceCommand("서율 룸세븐 초이즈", waiting);
  assert.equal(choice.ok, true);
  if (choice.ok) {
    assert.equal(choice.action, "choice");
    assert.equal(choice.confident, false);
  }

  const off = interpretVoiceCommand("서율 퇴끈", waiting);
  assert.equal(off.ok, true);
  if (off.ok) {
    assert.equal(off.action, "off");
    assert.equal(off.confident, false);
    assert.equal(off.question, "서율, 퇴근 맞습니까?");
  }

  const away = context([person("서율", { off: true })]);
  const back = interpretVoiceCommand("서율 복구이", away);
  assert.equal(back.ok, true);
  if (back.ok) {
    assert.equal(back.action, "return");
    assert.equal(back.confident, false);
  }

  const ongoing = context([person("서율", { ongoingEstablishment: "리치" })]);
  const finish = interpretVoiceCommand("서율 종로", ongoing);
  assert.equal(finish.ok, true);
  if (finish.ok) {
    assert.equal(finish.action, "finish");
    assert.equal(finish.confident, false);
    assert.equal(finish.spoken, "서율, 종료 완료");
  }
});

test("음성 안내는 결과 뒤 4초, 확인 대기는 그보다 길게 남는다", () => {
  assert.equal(VOICE_CAPTION_RESULT_MS, 4000);
  assert.ok(VOICE_CAPTION_WAITING_MS > VOICE_CAPTION_RESULT_MS);
});

test("진희와 지니와 진이는 같은 발음이고 초이스로 맞춘다", () => {
  assert.equal(pronunciationDistance("진희", "지니"), 0);
  assert.equal(pronunciationDistance("진희", "진이"), 0);
  assert.equal(pronunciationDistance("지니", "진이"), 0);

  const roster = context([person("지니")]);
  for (const phrase of ["진희 룸세븐 초이스", "지니 룸세븐 초이스", "진이 룸세븐 초이스"]) {
    const decision = interpretVoiceCommand(phrase, roster);
    assert.equal(decision.ok, true, phrase);
    if (!decision.ok) return;
    assert.equal(decision.staffName, "지니");
    assert.equal(decision.speechName, "지니");
    assert.equal(decision.action, "choice");
    assert.equal(decision.establishmentName, "룸세븐");
    assert.equal(decision.confident, true);
    assert.equal(decision.spoken, "지니, 룸세븐, 초이스 완료");
  }
});

test("붙여 부른 이름과 잘못 끊긴 띄어쓰기를 오늘 명단으로 나눈다", () => {
  const roster = context([person("서율"), person("윤서"), person("김씨")], ["리치", "룸세븐"]);
  const glued = interpretVoiceCommand("서율윤서리치초이스", roster);
  assert.equal(glued.ok, true);
  if (glued.ok) {
    assert.deepEqual(glued.staffNames, ["서율", "윤서"]);
    assert.equal(glued.establishmentName, "리치");
    assert.equal(glued.action, "choice");
    assert.equal(glued.confident, true);
    assert.equal(glued.spoken, "서율, 윤서, 리치, 초이스 완료");
  }

  const three = interpretVoiceCommand("서율윤서김씨리치초이스", roster);
  assert.equal(three.ok, true);
  if (three.ok) {
    assert.deepEqual(three.staffNames, ["서율", "윤서", "김씨"]);
    assert.equal(three.establishmentName, "리치");
    assert.equal(three.confident, true);
  }

  const broken = interpretVoiceCommand("서 율윤서 리치 초이스", roster);
  assert.equal(broken.ok, true);
  if (broken.ok) {
    assert.deepEqual(broken.staffNames, ["서율", "윤서"]);
    assert.equal(broken.establishmentName, "리치");
    assert.equal(broken.confident, true);
  }
});

test("지니서율팅은 두 명의 튕김으로 확인하고, 동작이 없으면 초이스로 묻는다", () => {
  const chosen = context([
    person("지니", { inChoice: true, choiceEstablishment: "리치" }),
    person("서율", { inChoice: true, choiceEstablishment: "리치" }),
  ]);
  const bounce = interpretVoiceCommand("지니서율팅", chosen);
  assert.equal(bounce.ok, true);
  if (bounce.ok) {
    assert.equal(bounce.action, "bounce-choice");
    assert.deepEqual(bounce.staffNames, ["지니", "서율"]);
    assert.equal(bounce.establishmentName, "리치");
    assert.equal(bounce.confident, false);
    assert.equal(bounce.question, "지니, 서율, 리치, 튕김 맞습니까?");
  }

  const roster = context([person("지니"), person("서율")], ["룸세븐"]);
  const missingAction = interpretVoiceCommand("지니서율룸세븐", roster);
  assert.equal(missingAction.ok, true);
  if (missingAction.ok) {
    assert.equal(missingAction.action, "choice");
    assert.deepEqual(missingAction.staffNames, ["지니", "서율"]);
    assert.equal(missingAction.establishmentName, "룸세븐");
    assert.equal(missingAction.confident, false);
    assert.equal(missingAction.question, "지니, 서율, 룸세븐, 초이스 맞습니까?");
  }
});

function finishContext(
  start: string,
  now: string,
  options: { isCurrentBusinessDay?: boolean; establishments?: string[] } = {},
): VoiceContext {
  return {
    ...context(
      [person("서율", { ongoingEstablishment: "리치", ongoingStart: start })],
      options.establishments,
    ),
    clock: { now, isCurrentBusinessDay: options.isCurrentBusinessDay ?? true },
  };
}

test("오전/오후 없이 말한 종료 시각은 영업 시간대로 읽고 시각까지 대답한다", () => {
  const cases: [phrase: string, start: string, now: string, time: string, spoken: string][] = [
    ["서율 10시 40분 종료", "22:30", "22:42", "22:40", "서율, 밤 10시 40분 종료 완료"],
    ["서율 밤 10시 40분 종료", "21:00", "22:42", "22:40", "서율, 밤 10시 40분 종료 완료"],
    ["서율 저녁 7시 종료", "18:10", "19:02", "19:00", "서율, 저녁 7시 종료 완료"],
    ["서율 12시 종료", "22:30", "00:03", "00:00", "서율, 밤 12시 종료 완료"],
    ["서율 자정 종료", "22:30", "00:03", "00:00", "서율, 밤 12시 종료 완료"],
    ["서율 자정에 종료", "22:30", "00:03", "00:00", "서율, 밤 12시 종료 완료"],
    ["서율 12시 반 종료", "22:30", "00:32", "00:30", "서율, 밤 12시 30분 종료 완료"],
    ["서율 2시 종료", "23:00", "02:01", "02:00", "서율, 새벽 2시 종료 완료"],
    ["서율 새벽 두 시 종료", "23:00", "02:01", "02:00", "서율, 새벽 2시 종료 완료"],
    ["서율 11시 종료", "22:00", "02:00", "23:00", "서율, 밤 11시 종료 완료"],
    ["서율 6시 종료", "01:00", "06:05", "06:00", "서율, 아침 6시 종료 완료"],
    ["서율 10시 40분에 종료", "22:30", "22:42", "22:40", "서율, 밤 10시 40분 종료 완료"],
    ["서율 10:40 종료", "22:30", "22:42", "22:40", "서율, 밤 10시 40분 종료 완료"],
  ];
  for (const [phrase, start, now, time, spoken] of cases) {
    const decision = interpretVoiceCommand(phrase, finishContext(start, now));
    assert.equal(decision.ok, true, `${phrase}: ${decision.spoken}`);
    if (!decision.ok) return;
    assert.equal(decision.time, time, phrase);
    assert.equal(decision.spoken, spoken, phrase);
    assert.equal(decision.confident, true, phrase);
  }
});

test("오전/오후와 24시간제로 말한 시각은 그대로 따른다", () => {
  const cases: [phrase: string, start: string, now: string, time: string][] = [
    ["서율 오후 10시 20분 종료", "22:00", "22:30", "22:20"],
    ["서율 22시 20분 종료", "22:00", "22:30", "22:20"],
    ["서율 22:20 종료", "22:00", "22:30", "22:20"],
    ["서율 0시 10분 종료", "22:00", "00:15", "00:10"],
    ["서율 02:10 종료", "22:00", "02:15", "02:10"],
    ["서율 오전 2시 종료", "22:00", "02:15", "02:00"],
    ["서율 오전 12시 종료", "22:00", "00:15", "00:00"],
    ["서율 오후 1시 종료", "11:00", "13:05", "13:00"],
  ];
  for (const [phrase, start, now, time] of cases) {
    const decision = interpretVoiceCommand(phrase, finishContext(start, now));
    assert.equal(decision.ok, true, `${phrase}: ${decision.spoken}`);
    if (decision.ok) assert.equal(decision.time, time, phrase);
  }
  // 오전이라고 분명히 말하면 저녁으로 바꾸지 않고, 길어진 근무시간만 되묻는다.
  const explicit = interpretVoiceCommand("서율 오전 10시 40분 종료", finishContext("22:30", "10:45"));
  assert.equal(explicit.ok, true);
  if (!explicit.ok) return;
  assert.equal(explicit.time, "10:40");
  assert.equal(explicit.confident, false);
  assert.equal(explicit.question, "서율, 아침 10시 40분 종료하면 12시간 10분입니다. 맞습니까?");
});

test("종료 시각이 시작보다 이르면 저장하지 않고, 근무가 길거나 아직 안 된 시각이면 되묻는다", () => {
  const early = interpretVoiceCommand("서율 10시 종료", finishContext("22:30", "22:42"));
  assert.equal(early.ok, false);
  assert.match(early.spoken, /시작이 밤 10시 30분입니다/);

  const long = interpretVoiceCommand("서율 종료", finishContext("20:00", "05:00"));
  assert.equal(long.ok, true);
  if (long.ok) {
    assert.equal(long.confident, false);
    assert.equal(long.time, undefined);
    assert.equal(long.question, "서율, 지금 종료하면 9시간입니다. 맞습니까?");
  }

  const future = interpretVoiceCommand("서율 새벽 2시 종료", finishContext("22:30", "23:00"));
  assert.equal(future.ok, true);
  if (future.ok) {
    assert.equal(future.confident, false);
    assert.match(future.question, /아직 안 된 시각/);
  }

  // 지난 날짜를 보고 있으면 지금 시각과 비교하지 않는다.
  const past = interpretVoiceCommand(
    "서율 2시 종료",
    finishContext("22:30", "20:00", { isCurrentBusinessDay: false }),
  );
  assert.equal(past.ok, true);
  if (past.ok) {
    assert.equal(past.time, "02:00");
    assert.equal(past.confident, true);
  }
});

test("시각이 이상한 말은 시각만 다르게 들린 다른 후보로 저장하지 않는다", () => {
  const decision = interpretVoiceHearings(
    ["서율 10시 종료", "서율 10시 40분 종료"],
    finishContext("22:30", "22:42"),
  );
  assert.equal(decision.ok, false);
  assert.match(decision.spoken, /시작이/);
});

test("가게나 사람 이름에 든 밤, 새벽은 시각으로 떼지 않는다", () => {
  const night = interpretVoiceCommand("민주 달밤 10시 초이스", {
    ...context([person("하퍼 민주")], ["달밤", "홍콩"]),
    clock: { now: "21:50", isCurrentBusinessDay: true },
  });
  assert.equal(night.ok, true, night.spoken);
  if (night.ok) {
    assert.equal(night.establishmentName, "달밤");
    assert.equal(night.time, "22:00");
  }
  const dawn = interpretVoiceCommand("민주 새벽 10시 초이스", context([person("하퍼 민주")], ["새벽", "홍콩"]));
  assert.equal(dawn.ok, true, dawn.spoken);
  if (dawn.ok) {
    assert.equal(dawn.establishmentName, "새벽");
    assert.equal(dawn.time, "22:00");
  }
});

test("퇴근처럼 말한 시각을 저장하지 않는 동작은 시각을 읽어 주지 않는다", () => {
  const off = interpretVoiceCommand("서율 10시 퇴근", context([person("서율")]));
  assert.equal(off.ok, true, off.spoken);
  if (off.ok) assert.equal(off.spoken, "서율, 퇴근 완료");
});

test("되물은 뒤의 대답은 시각과 동작만 짧게 읽는다", () => {
  const decision = interpretVoiceCommand("은제 팀", day);
  assert.equal(decision.ok, true);
  if (decision.ok) assert.equal(decision.confirmedSpoken, "튕김 완료");
});

test("앱이 읽은 결과 안내는 명령으로 듣지 않는다", () => {
  const reply = "박선아, 밤 10시 40분 종료 완료";
  for (const heard of [reply, "박선아 밤 10시 40분 종료 완료", "종료 완료", "완료"]) {
    assert.equal(isReplyEcho(heard, reply), true, heard);
  }
  assert.equal(isReplyEcho("다시 말해 주세요", "가게 이름을 다시 말해 주세요"), true);
  assert.equal(isReplyEcho("저장 실패", "저장 실패"), true);
  assert.equal(isReplyEcho("박선아는 진행 중이 아닙니다", "박선아는 진행 중이 아닙니다"), true);
  assert.equal(isReplyEcho("박선아 되돌렸습니다", "박선아 되돌렸습니다"), true);
});

test("안내 직후에 같은 명령을 다시 말해도 버리지 않는다", () => {
  assert.equal(isReplyEcho("박선아 종료", "박선아 종료 완료"), false);
  assert.equal(isReplyEcho("박선아 밤 10시 40분 종료", "박선아, 밤 10시 40분 종료 완료"), false);
  assert.equal(isReplyEcho("방금 거 취소", "박선아 종료 완료"), false);
  assert.equal(isReplyEcho("김태강 홍콩 초이스", "박선아 홍콩 초이스 완료"), false);
  assert.equal(isReplyEcho("", "완료"), false);
});

test("다 읽었으면 바로 듣고, 끝 신호가 너무 빠르면 예상 시간만큼 기다린다", () => {
  assert.equal(speechTailWait({ started: true, elapsedMs: 1200, chars: 12 }), 200);
  // 12자는 약 1.8초로 보고 남은 시간에 여유를 더한다.
  assert.equal(speechTailWait({ started: true, elapsedMs: 100, chars: 12 }), 2100);
  assert.equal(speechTailWait({ started: false, elapsedMs: 1200, chars: 12 }), 1000);
  assert.equal(speechTailWait({ started: false, elapsedMs: 8000, chars: 60 }), 400);
});
