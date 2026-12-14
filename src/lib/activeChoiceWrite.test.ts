import assert from "node:assert/strict";
import test from "node:test";
import { FieldPath, deleteField } from "firebase/firestore";
import type { ActiveChoice } from "../types.ts";
import {
  applyChoiceRemoval,
  applyChoiceUpsert,
  buildActiveChoiceFieldWrites,
  isMissingDocumentError,
  restoreChoiceKeys,
} from "./activeChoiceWrite.ts";

const choice = (establishmentName: string, choiceTime: string): ActiveChoice => ({
  establishmentName,
  choiceTime,
});

test("점이나 특수문자가 있는 이름은 activeChoices의 한 필드로 쓴다", () => {
  const writes = buildActiveChoiceFieldWrites([
    { name: "김.철수", value: choice("먼저", "21:00") },
    { name: "김.철수", value: choice("나중", "21:10") },
    { name: "이/영희", value: choice("가게", "22:00") },
    { name: "박*민", value: deleteField() },
  ]);

  assert.equal(writes.length, 3);
  assert.equal(
    writes[0].path.isEqual(new FieldPath("activeChoices", "김.철수")),
    true,
  );
  assert.equal(
    writes[0].path.isEqual(new FieldPath("activeChoices", "김", "철수")),
    false,
  );
  assert.deepEqual(writes[0].value, choice("나중", "21:10"));
  assert.equal(
    writes[1].path.isEqual(new FieldPath("activeChoices", "이/영희")),
    true,
  );
  assert.equal(writes[2].path.isEqual(new FieldPath("activeChoices", "박*민")), true);
});

test("초이스 낙관적 반영은 해당 키만 바꾸고, 실패하면 그 키만 되돌린다", () => {
  const previous = {
    "김.철수": choice("미술관", "21:00"),
    이영희: choice("갤러리", "20:00"),
  };

  const removed = applyChoiceRemoval(previous, ["김.철수"]);
  assert.deepEqual(Object.keys(removed), ["이영희"]);

  const restored = restoreChoiceKeys(
    { ...removed, 박민수: choice("새로", "22:00") },
    previous,
    ["김.철수"],
  );
  assert.deepEqual(restored["김.철수"], choice("미술관", "21:00"));
  assert.deepEqual(restored["박민수"], choice("새로", "22:00"));
  assert.deepEqual(restored["이영희"], choice("갤러리", "20:00"));

  const added = applyChoiceUpsert(previous, ["박.민수"], choice("카페", "19:30"));
  assert.deepEqual(added["박.민수"], choice("카페", "19:30"));
  assert.deepEqual(added["이영희"], choice("갤러리", "20:00"));

  const undone = restoreChoiceKeys(added, previous, ["박.민수"]);
  assert.equal(Object.prototype.hasOwnProperty.call(undone, "박.민수"), false);
  assert.deepEqual(undone["김.철수"], choice("미술관", "21:00"));
});

test("출석 문서가 없을 때의 오류만 누락으로 본다", () => {
  assert.equal(isMissingDocumentError({ code: "not-found" }), true);
  assert.equal(isMissingDocumentError({ code: "firestore/not-found" }), true);
  assert.equal(isMissingDocumentError({ code: "unavailable" }), false);
  assert.equal(isMissingDocumentError(new Error("No document to update")), false);
  assert.equal(isMissingDocumentError(null), false);
});
