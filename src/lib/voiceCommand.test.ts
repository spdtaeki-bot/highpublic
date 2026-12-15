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

test("초이스가 아닌 사람의 진행은 저장하지 않는다", () => {
  const decision = interpretVoiceCommand("희지 진행", day);
  assert.equal(decision.ok, false);
  if (decision.ok) return;
  assert.match(decision.spoken, /초이스 상태/);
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
