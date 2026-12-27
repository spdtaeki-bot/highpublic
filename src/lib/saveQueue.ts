/** 앞선 저장이 끝나지 않아도 이 시간이 지나면 다음 저장을 보낸다. */
export const SAVE_QUEUE_WAIT_MS = 4000;

/**
 * 같은 사람의 저장을 누른 순서대로 보낸다.
 * 화면이 저장보다 먼저 바뀌므로, 진행이 저장되기 전에 종료를 누를 수 있다.
 * 오프라인에서는 기다리지 않는다. 기기에 쌓인 순서대로 나중에 전송된다.
 */
export function createSaveQueue(isOffline: () => boolean, waitMs = SAVE_QUEUE_WAIT_MS) {
  const lastByName = new Map<string, Promise<unknown>>();
  return function enqueue<T>(names: string[], run: () => Promise<T>): Promise<T> {
    const before = names.flatMap((name) => lastByName.get(name) ?? []);
    const ready =
      before.length === 0 || isOffline()
        ? Promise.resolve()
        : withTimeout(Promise.allSettled(before), waitMs);
    const task = ready.then(run);
    names.forEach((name) => lastByName.set(name, task));
    const clear = () => {
      names.forEach((name) => {
        if (lastByName.get(name) === task) lastByName.delete(name);
      });
    };
    task.then(clear, clear);
    return task;
  };
}

/** 시간 안에 끝나지 않으면 undefined. 원래 작업은 취소하지 않는다. */
export function withTimeout<T>(work: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout>;
  const expired = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), ms);
  });
  return Promise.race([work, expired]).finally(() => clearTimeout(timer));
}
