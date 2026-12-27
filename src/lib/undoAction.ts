import type { ActiveChoice, DispatchRecord } from "../types";
import { isOngoingRecord, toMillis } from "./pendingActions";

/** 되돌리기 전에 "내가 저장한 그대로인지" 확인하는 기록 필드 */
const GUARD_FIELDS = [
  "establishmentName",
  "systemType",
  "paymentMethod",
  "isStaffPaid",
  "isBanti",
  "isNoBanti",
  "isRoundUp",
  "isRoundDownHalf",
  "isRoundDownFull",
  "extraFullUnits",
  "tip",
  "isPass",
  "depositorName",
  "collectedAmount",
] as const;

export type RecordGuard = Record<string, unknown>;

export interface ChoiceEntry {
  key: string;
  value: ActiveChoice;
}

export type UndoItem = { name: string } & (
  | {
      kind: "finish";
      recordId: string;
      startMs: number;
      endMs: number;
      guard: RecordGuard;
      /** 종료하기 전부터 초이스가 들어 있었는지 */
      hadChoice?: boolean;
    }
  | {
      kind: "progress";
      recordId: string;
      startMs: number;
      guard: RecordGuard;
      /** 진행 전의 초이스. 초이스 없이 바로 진행한 경우에는 없다. */
      choice?: ChoiceEntry;
    }
  | {
      kind: "bounce";
      bounceId: string;
      establishmentName: string;
      time: string;
      choice?: ChoiceEntry;
      /** 진행 중에 튕겨서 지운 기록의 원본 */
      removed?: { id: string; data: Record<string, any> };
    }
  | { kind: "off"; staffId: string; offMs: number }
);

export interface UndoPlan {
  date: string;
  items: UndoItem[];
}

export interface UndoResult {
  undone: string[];
  /** retry: 확인하지 못했을 뿐이라 같은 동작을 다시 시도해도 된다 */
  blocked: { name: string; reason: string; retry?: boolean }[];
}

/** 되돌리는 순간 서버에 있는 값 */
export interface UndoCurrent {
  /** 대상 파견 기록. 없으면 undefined */
  record?: Record<string, any>;
  /** 같은 직원의 같은 날 다른 기록 */
  others: DispatchRecord[];
  bounce?: Record<string, any>;
  attendance?: Record<string, any>;
}

export function captureGuard(record: Record<string, any>): RecordGuard {
  const guard: RecordGuard = {};
  for (const field of GUARD_FIELDS) guard[field] = normalized(record[field]);
  guard.collectedAt = stamp(record.collectedAt);
  guard.additionalCollectedAt = stamp(record.additionalCollectedAt);
  guard.staffPaidAt = stamp(record.staffPaidAt);
  guard.collections = Array.isArray(record.collectionHistory) ? record.collectionHistory.length : 0;
  return guard;
}

/** 되돌려도 되면 null, 그사이 바뀌었으면 사용자에게 보여 줄 이유를 돌려준다. */
export function undoBlockedReason(item: UndoItem, current: UndoCurrent): string | null {
  const attendance = current.attendance || {};
  if (item.kind === "off") {
    const off = (attendance.offStaffIds || []).includes(item.staffId);
    if (!off) return "이미 복귀되어 있습니다";
    if (toMillis(attendance.offTimes?.[item.staffId]) !== item.offMs) {
      return "그사이 퇴근 기록이 바뀌었습니다";
    }
    return null;
  }

  const choices = attendance.activeChoices || {};
  const choiceKey = item.kind === "finish" ? undefined : item.choice?.key;
  const hadChoice = item.kind === "finish" && item.hadChoice;
  if (!hadChoice && (choices[item.name] || (choiceKey && choices[choiceKey]))) return "그사이 새 초이스가 들어갔습니다";

  if (item.kind === "finish") {
    const problem = recordProblem(item, current.record, item.endMs);
    if (problem) return problem;
    return laterRecordProblem(current.others, item.startMs);
  }
  if (item.kind === "progress") {
    const problem = recordProblem(item, current.record, item.startMs);
    if (problem) return problem;
    return laterRecordProblem(current.others, item.startMs);
  }

  if (!current.bounce) return "튕김 기록이 이미 지워졌습니다";
  if (
    current.bounce.establishmentName !== item.establishmentName ||
    current.bounce.time !== item.time
  ) {
    return "그사이 튕김 기록이 바뀌었습니다";
  }
  if (item.removed) {
    if (current.record) return "그사이 같은 기록이 다시 생겼습니다";
    return laterRecordProblem(current.others, toMillis(item.removed.data.startTime));
  }
  return current.others.some(isOngoingRecord) ? "그사이 다른 진행이 시작됐습니다" : null;
}

function recordProblem(
  item: { startMs: number; guard: RecordGuard },
  record: Record<string, any> | undefined,
  endMs: number,
): string | null {
  if (!record) return "기록이 이미 지워졌습니다";
  if (toMillis(record.startTime) !== item.startMs || toMillis(record.endTime) !== endMs) {
    return "그사이 기록 시간이 바뀌었습니다";
  }
  const now = captureGuard(record);
  const same = Object.keys(item.guard).every((field) => Object.is(now[field], item.guard[field]));
  return same ? null : "그사이 기록이 수정됐습니다";
}

/** 다시 진행 중으로 돌아가면 겹치게 될 기록이 있는지 본다. */
function laterRecordProblem(others: DispatchRecord[], startMs: number): string | null {
  const clash = others.some(
    (record) => isOngoingRecord(record) || toMillis(record.endTime) > startMs,
  );
  return clash ? "시간이 겹치는 다른 기록이 있습니다" : null;
}

function normalized(value: unknown): unknown {
  return value === undefined || value === null || value === "" || value === false || value === 0
    ? null
    : value;
}

function stamp(value: unknown): number | null {
  const time = toMillis(value);
  return Number.isNaN(time) ? null : time;
}

/** "박선아" 또는 "박선아 외 2명" */
export function summarizeNames(names: string[]): string {
  return names.length > 1 ? `${names[0]} 외 ${names.length - 1}명` : names[0] || "";
}

const UNDO_PHRASES = [
  /^(방금|아까|좀전|조금전|금방|지금)(꺼|거|것|껀|건|걸|그거|한거|한것)?(를|을)?(취소|되돌)/,
  /^(되돌리기|되돌려|되돌리|원래대로)/,
  /^(취소|되돌리기)(해|해줘|해주세요)?(방금|아까)(꺼|거|것)?$/,
];

/** "방금 거 취소", "되돌려 줘"처럼 마지막 동작을 되돌리라는 말인지 */
export function isUndoPhrase(transcript: string): boolean {
  const text = transcript.replace(/[\s.,!?]+/g, "");
  return UNDO_PHRASES.some((pattern) => pattern.test(text));
}
