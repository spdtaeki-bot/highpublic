import type { DispatchRecord } from "../types";

/**
 * 진행, 종료, 퇴근을 누른 순간 화면에 먼저 보이기 위한 "저장 중" 변경.
 * 화면 상태에만 덧씌우고 금액 계산에는 쓰지 않는다. 금액은 저장된 기록으로만 계산한다.
 */
export type PendingOp = { key: string; date: string } & (
  | { kind: "start"; record: DispatchRecord & { id: string } }
  | { kind: "finish"; recordId: string; endTime: DispatchRecord["endTime"] }
  | { kind: "remove"; recordId: string }
  | { kind: "off"; staffId: string; offTime: unknown }
  | { kind: "return"; staffId: string }
);

/** 서버(또는 이 기기 저장소)에서 온 자료. 날짜를 바꾸는 동안 둘의 날짜가 다를 수 있다. */
export interface SavedDay {
  recordsDate: string;
  records: DispatchRecord[];
  offDate: string;
  offStaffIds: string[];
}

/** 같은 저장 요청이 두 번 들어와도 문서가 하나만 생기도록 정한 파견 기록 ID */
export function dispatchDocId(
  uid: string,
  date: string,
  staffName: string,
  start: Date,
  end: Date,
): string {
  return [uid, date, encodeURIComponent(staffName.trim()), start.getTime(), end.getTime()].join("_");
}

export function toMillis(value: any): number {
  if (!value) return NaN;
  return (value.toDate ? value.toDate() : new Date(value)).getTime();
}

/** 시작과 종료가 같으면 아직 진행 중인 기록이다. */
export function isOngoingRecord(record: Pick<DispatchRecord, "startTime" | "endTime">): boolean {
  return toMillis(record.startTime) === toMillis(record.endTime);
}

export function overlayRecords(
  date: string,
  records: DispatchRecord[],
  ops: readonly PendingOp[],
): DispatchRecord[] {
  let next = records;
  for (const op of ops) {
    if (op.date !== date) continue;
    if (op.kind === "start") {
      if (!next.some((record) => record.id === op.record.id)) next = [op.record, ...next];
    } else if (op.kind === "finish") {
      if (!next.some((record) => record.id === op.recordId && isOngoingRecord(record))) continue;
      next = next.map((record) =>
        record.id === op.recordId ? { ...record, endTime: op.endTime } : record,
      );
    } else if (op.kind === "remove") {
      if (!next.some((record) => record.id === op.recordId)) continue;
      next = next.filter((record) => record.id !== op.recordId);
    }
  }
  return next;
}

export function overlayOff(
  date: string,
  offStaffIds: string[],
  offTimes: Record<string, any>,
  ops: readonly PendingOp[],
): { offStaffIds: string[]; offTimes: Record<string, any> } {
  let ids = offStaffIds;
  let times = offTimes;
  for (const op of ops) {
    if (op.date !== date) continue;
    if (op.kind === "off" && !ids.includes(op.staffId)) {
      ids = [...ids, op.staffId];
      times = { ...times, [op.staffId]: op.offTime };
    } else if (op.kind === "return" && ids.includes(op.staffId)) {
      ids = ids.filter((id) => id !== op.staffId);
      times = { ...times };
      delete times[op.staffId];
    }
  }
  return { offStaffIds: ids, offTimes: times };
}

/**
 * 저장된 자료에 이미 나타난 변경을 걷어낸다.
 * 남겨 두면 다른 기기에서 다시 바꾼 내용을 이 화면이 계속 덮게 된다.
 */
export function dropReflectedOps(ops: PendingOp[], saved: SavedDay): PendingOp[] {
  const starting = new Set(
    ops.flatMap((op) => (op.kind === "start" ? [op.record.id] : [])),
  );
  const next = ops.filter((op) => {
    if (op.kind === "off" || op.kind === "return") {
      if (op.date !== saved.offDate) return true;
      return saved.offStaffIds.includes(op.staffId) !== (op.kind === "off");
    }
    if (op.date !== saved.recordsDate) return true;
    if (op.kind === "start") return !saved.records.some((record) => record.id === op.record.id);
    const record = saved.records.find((item) => item.id === op.recordId);
    if (!record) return starting.has(op.recordId);
    return op.kind === "remove" || isOngoingRecord(record);
  });
  return next.length === ops.length ? ops : next;
}
