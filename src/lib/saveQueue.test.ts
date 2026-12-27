import assert from "node:assert/strict";
import test from "node:test";
import { createSaveQueue, withTimeout } from "./saveQueue.ts";

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

test("같은 사람의 저장은 누른 순서대로, 다른 사람은 기다리지 않고 보낸다", async () => {
  const log: string[] = [];
  const enqueue = createSaveQueue(() => false);
  const first = enqueue(["박선아"], async () => {
    await wait(20);
    log.push("진행");
  });
  const second = enqueue(["박선아"], async () => void log.push("종료"));
  const other = enqueue(["김태강"], async () => void log.push("다른 사람"));
  await Promise.all([first, second, other]);
  assert.deepEqual(log, ["다른 사람", "진행", "종료"]);
});

test("앞선 저장이 실패해도 다음 저장은 진행한다", async () => {
  const enqueue = createSaveQueue(() => false);
  const failed = enqueue(["박선아"], async () => {
    throw new Error("실패");
  });
  const next = enqueue(["박선아"], async () => "저장");
  await assert.rejects(failed);
  assert.equal(await next, "저장");
});

test("앞선 저장이 끝나지 않으면 기다리는 시간이 지나 보내고, 오프라인이면 바로 보낸다", async () => {
  const stuck = () => new Promise<string>(() => {});
  const online = createSaveQueue(() => false, 10);
  void online(["박선아"], stuck);
  assert.equal(await online(["박선아"], async () => "저장"), "저장");

  const offline = createSaveQueue(() => true, 60000);
  void offline(["박선아"], stuck);
  assert.equal(await offline(["박선아"], async () => "저장"), "저장");
});

test("시간 안에 끝나지 않으면 undefined를 돌려준다", async () => {
  assert.equal(await withTimeout(Promise.resolve(1), 10), 1);
  assert.equal(await withTimeout(new Promise(() => {}), 5), undefined);
});
