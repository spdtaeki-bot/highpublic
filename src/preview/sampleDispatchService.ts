import { deferWhileCollectTyping } from "../lib/collectTypingGate";
import {
  commitBulkCollectionPlan,
  commitBulkCollectRestore,
  planBulkCollectionWrites,
  type BulkCollectBackup,
  type BulkCollectionOperation,
  type BulkCollectionSaveResult,
} from "../lib/bulkCollect";
import { dispatchDocId } from "../lib/pendingActions";
import { undoBlockedReason, type UndoPlan, type UndoResult } from "../lib/undoAction";
import type { ActiveChoice, BouncedRecord, DispatchRecord, Staff, StaffType } from "../types";
import { calculateDispatchMoney } from "../lib/dispatchPricing";
import {
  assignedHopperHourlyRate,
  collectedAmountPatchAfterHopperReprice,
  nextHopperTcRateHistory,
  resolveStaffForDispatch,
  type HopperTcRate,
} from "../lib/hopperTcRate";
import {
  buildSampleRecords,
  buildSampleStaff,
  previewStamp,
  SAMPLE_DATE,
  SAMPLE_ESTABLISHMENTS,
} from "./sampleData";

export const FIXED_UID = "office_admin";

/** 느린 연결, 저장 실패, 구독 오류를 미리보기에서 만들어 보기 위한 값. 화면 콘솔이나 자동 확인에서 바꾼다. */
const network = { delayMs: 0, failNext: 0, subscribeError: "" };
if (typeof window !== "undefined") {
  (window as any).__HIGH_PUBLIC_PREVIEW_NETWORK__ = network;
}

async function simulateSave() {
  if (network.delayMs > 0) await new Promise((resolve) => setTimeout(resolve, network.delayMs));
  if (network.failNext > 0) {
    network.failNext -= 1;
    throw new Error("미리보기 저장 실패");
  }
}

const records = buildSampleRecords();
const staff = buildSampleStaff();
const establishments = SAMPLE_ESTABLISHMENTS.map((name, index) => ({
  id: `est-${index + 1}`,
  name,
}));
const bounced: BouncedRecord[] = [];
const attendance = new Map<
  string,
  {
    staffIds: string[];
    offStaffIds: string[];
    checkInTimes: Record<string, ReturnType<typeof previewStamp>>;
    offTimes: Record<string, ReturnType<typeof previewStamp>>;
    manualDailyProfits: Record<string, number>;
    activeChoices: Record<string, ActiveChoice>;
  }
>();

attendance.set(SAMPLE_DATE, {
  staffIds: staff.map((person) => person.id!),
  offStaffIds: [],
  checkInTimes: Object.fromEntries(
    staff.map((person) => [person.id!, previewStamp(`${SAMPLE_DATE}T18:10:00`)]),
  ),
  offTimes: {},
  manualDailyProfits: {},
  activeChoices: {},
});

const dispatchListeners = new Set<() => void>();
const unpaidListeners = new Set<() => void>();
const staffListeners = new Set<() => void>();
const establishmentListeners = new Set<() => void>();
const attendanceListeners = new Set<() => void>();
const bouncedListeners = new Set<() => void>();

if (typeof window !== "undefined") {
  (window as any).__HIGH_PUBLIC_PREVIEW_LISTENERS__ = () => ({
    dispatch: dispatchListeners.size,
    unpaid: unpaidListeners.size,
    staff: staffListeners.size,
    establishments: establishmentListeners.size,
    attendance: attendanceListeners.size,
    bounced: bouncedListeners.size,
  });
}

function emitAll() {
  deferWhileCollectTyping("sample-updates", () => {
    dispatchListeners.forEach((listener) => listener());
    unpaidListeners.forEach((listener) => listener());
    staffListeners.forEach((listener) => listener());
    establishmentListeners.forEach((listener) => listener());
    attendanceListeners.forEach((listener) => listener());
    bouncedListeners.forEach((listener) => listener());
  });
}

function isDeleteField(value: unknown): boolean {
  return Boolean(
    value &&
      typeof value === "object" &&
      "_methodName" in value &&
      (value as { _methodName?: string })._methodName === "deleteField",
  );
}

function applyPatch(target: Record<string, unknown>, patch: Record<string, unknown>) {
  for (const [key, value] of Object.entries(patch)) {
    if (isDeleteField(value)) delete target[key];
    else target[key] = value;
  }
}

export const checkTimeOverlap = (
  existing: DispatchRecord[],
  staffName: string,
  startTime: Date,
  endTime: Date,
  excludeIds?: string | string[],
) => {
  const excluded = Array.isArray(excludeIds) ? excludeIds : excludeIds ? [excludeIds] : [];
  const isNewOngoing = startTime.getTime() === endTime.getTime();
  return existing.some((record) => {
    if (record.id && excluded.includes(record.id)) return false;
    if (record.staffName !== staffName) return false;
    const start = record.startTime.toDate ? record.startTime.toDate() : new Date(record.startTime);
    const end = record.endTime.toDate ? record.endTime.toDate() : new Date(record.endTime);
    const isExistingOngoing = start.getTime() === end.getTime();
    if (isExistingOngoing) return isNewOngoing || endTime > start;
    if (isNewOngoing) return end > startTime;
    return startTime < end && endTime > start;
  });
};

export const subscribeToDispatches = (
  date: string,
  callback: (records: DispatchRecord[]) => void,
  onError?: (error: Error) => void,
  onSync?: (synced: boolean) => void,
) => {
  if (network.subscribeError) {
    const error = new Error(network.subscribeError);
    setTimeout(() => onError?.(error), 0);
    return () => false;
  }
  const emit = () => callback(records.filter((record) => record.date === date));
  dispatchListeners.add(emit);
  emit();
  onSync?.(network.delayMs === 0);
  if (network.delayMs > 0) setTimeout(() => onSync?.(true), network.delayMs);
  return () => dispatchListeners.delete(emit);
};

export const subscribeToAllUnpaidDispatches = (callback: (records: DispatchRecord[]) => void) => {
  const emit = () => callback(records.filter((record) => record.wasUnpaid));
  unpaidListeners.add(emit);
  emit();
  return () => unpaidListeners.delete(emit);
};

export const subscribeToUnpaidStaffDispatches = (callback: (records: DispatchRecord[]) => void) => {
  const emit = () => callback(records.filter((record) => record.isStaffPaid === false));
  unpaidListeners.add(emit);
  emit();
  return () => unpaidListeners.delete(emit);
};

export const fetchPaidStaffDispatches = async () =>
  records.filter((record) => record.isStaffPaid === true);

export const subscribeToBouncedRecords = (
  date: string,
  callback: (records: BouncedRecord[]) => void,
) => {
  const emit = () => callback(bounced.filter((record) => record.date === date));
  bouncedListeners.add(emit);
  emit();
  return () => bouncedListeners.delete(emit);
};

export const subscribeToStaff = (callback: (staffList: Staff[]) => void) => {
  const emit = () => callback(staff.map((person) => ({ ...person })));
  staffListeners.add(emit);
  emit();
  return () => staffListeners.delete(emit);
};

function priceSampleRecord(record: DispatchRecord, existing: DispatchRecord[]) {
  const staffId =
    record.staffId || resolveStaffForDispatch(staff, record)?.id;
  const hopperHourlyRate = assignedHopperHourlyRate(staff, {
    ...record,
    staffId,
  });
  const money = calculateDispatchMoney(
    { ...record, staffId, hopperHourlyRate },
    existing.map((item) => ({
      ...item,
      hopperHourlyRate: assignedHopperHourlyRate(staff, item),
    })),
  );
  return { money, staffId };
}

function repriceSampleStaffDate(staffName: string, date: string) {
  const day = records
    .filter((record) => record.staffName === staffName && record.date === date)
    .sort((a, b) => {
      const aStart = a.startTime?.toDate ? a.startTime.toDate() : new Date(a.startTime);
      const bStart = b.startTime?.toDate ? b.startTime.toDate() : new Date(b.startTime);
      return aStart.getTime() - bStart.getTime();
    });
  day.forEach((record, index) => {
    if (record.systemType === "TABLE") return;
    const previousTotal = record.totalAmount || 0;
    const { money, staffId } = priceSampleRecord(record, day.slice(0, index));
    const collectionPatch =
      record.systemType === "HOPPER"
        ? collectedAmountPatchAfterHopperReprice(record, previousTotal, money.totalAmount)
        : {};
    Object.assign(record, {
      durationHours: money.durationHours,
      totalAmount: money.totalAmount,
      commission: money.commission,
      staffPayment: money.staffPayment,
      tip: money.tip,
      ...(staffId ? { staffId } : {}),
      ...collectionPatch,
    });
  });
}

export const subscribeToEstablishments = (
  callback: (items: { id: string; name: string }[]) => void,
) => {
  const emit = () => callback(establishments.map((item) => ({ ...item })));
  establishmentListeners.add(emit);
  emit();
  return () => establishmentListeners.delete(emit);
};

export const subscribeToAttendance = (
  date: string,
  callback: (data: {
    staffIds: string[];
    offStaffIds: string[];
    checkInTimes?: Record<string, unknown>;
    offTimes?: Record<string, unknown>;
    manualDailyProfits?: Record<string, number>;
    activeChoices?: Record<string, ActiveChoice>;
  }) => void,
  _onError?: (error: Error) => void,
  onSync?: (synced: boolean) => void,
) => {
  const emit = () => {
    const day = attendance.get(date);
    callback({
      staffIds: day?.staffIds || [],
      offStaffIds: [...(day?.offStaffIds || [])],
      checkInTimes: day?.checkInTimes || {},
      offTimes: { ...day?.offTimes },
      manualDailyProfits: day?.manualDailyProfits || {},
      activeChoices: { ...day?.activeChoices },
    });
  };
  attendanceListeners.add(emit);
  emit();
  onSync?.(network.delayMs === 0);
  if (network.delayMs > 0) setTimeout(() => onSync?.(true), network.delayMs);
  return () => attendanceListeners.delete(emit);
};

export const subscribeToWeeklyAttendance = (
  startDate: string,
  endDate: string,
  callback: (attendanceList: Array<{ date: string; staffIds: string[]; checkInTimes?: Record<string, unknown> }>) => void,
) => {
  const emit = () => {
    callback(
      [...attendance.entries()]
        .filter(([date]) => date >= startDate && date <= endDate)
        .map(([date, day]) => ({
          date,
          staffIds: day.staffIds,
          checkInTimes: day.checkInTimes,
        })),
    );
  };
  attendanceListeners.add(emit);
  emit();
  return () => attendanceListeners.delete(emit);
};

export const subscribeToDispatchesByDateRange = (
  startDate: string,
  endDate: string,
  callback: (rows: DispatchRecord[]) => void,
) => {
  const emit = () =>
    callback(records.filter((record) => record.date >= startDate && record.date <= endDate));
  dispatchListeners.add(emit);
  emit();
  return () => dispatchListeners.delete(emit);
};

export const subscribeToBouncedByDateRange = (
  startDate: string,
  endDate: string,
  callback: (rows: BouncedRecord[]) => void,
) => {
  const emit = () =>
    callback(bounced.filter((record) => record.date >= startDate && record.date <= endDate));
  bouncedListeners.add(emit);
  emit();
  return () => bouncedListeners.delete(emit);
};

export const subscribeToAttendanceByDateRange = subscribeToWeeklyAttendance;

export const updateDispatch = async (id: string, data: Partial<DispatchRecord>) => {
  await simulateSave();
  const index = records.findIndex((item) => item.id === id);
  if (index < 0) return;
  const record = (records[index] = { ...records[index] });
  applyPatch(record as unknown as Record<string, unknown>, data as Record<string, unknown>);
  emitAll();
};

export const updateDispatchesAtomically = async (
  updates: Array<{ id: string; updates: Partial<DispatchRecord> }>,
) => {
  updates.forEach(({ id, updates: patch }) => {
    const record = records.find((item) => item.id === id);
    if (record) {
      applyPatch(
        record as unknown as Record<string, unknown>,
        patch as Record<string, unknown>,
      );
    }
  });
  emitAll();
};

const bulkCollectBackups = new Map<string, BulkCollectBackup>();

export const applyBulkCollectionsAtomically = async (
  operations: BulkCollectionOperation[],
): Promise<BulkCollectionSaveResult> => {
  const recordsById = new Map(
    records.flatMap((record) => (record.id ? [[record.id, record] as const] : [])),
  );
  const createdAt = new Date();
  const plan = planBulkCollectionWrites({
    operations,
    recordsById,
    createdAt,
    nonce: `${createdAt.getTime()}-preview`,
    collectedAtFor: (operation) => previewStamp(operation.collectedAt.toISOString()),
  });
  commitBulkCollectionPlan(plan, {
    setBackup: (backup) => {
      bulkCollectBackups.set(backup.backupId, backup);
    },
    updateRecord: (id, updates) => {
      const record = records.find((item) => item.id === id);
      if (record) {
        applyPatch(
          record as unknown as Record<string, unknown>,
          updates as Record<string, unknown>,
        );
      }
    },
  });
  emitAll();
  return {
    appliedOperationIds: plan.appliedOperationIds,
    skippedOperationIds: plan.skippedOperationIds,
    backup: plan.backup,
  };
};

export const restoreBulkCollectionBackup = async (backupId: string) => {
  const outcome = commitBulkCollectRestore(bulkCollectBackups.get(backupId), {
    setRecord: (id, data) => {
      const index = records.findIndex((record) => record.id === id);
      if (index < 0) throw new Error("되돌릴 원본 기록을 찾지 못했습니다.");
      records[index] = { ...data, id } as DispatchRecord;
    },
    markRestored: (restoredAt) => {
      const backup = bulkCollectBackups.get(backupId);
      if (backup) bulkCollectBackups.set(backupId, { ...backup, restoredAt });
    },
  });
  if (outcome.error || !outcome.restored) {
    throw new Error(outcome.error || "일괄 수금을 되돌리지 못했습니다.");
  }
  emitAll();
  return outcome.restored;
};

export const payUnpaidDispatches = async (
  ids: string[],
  method: "CASH" | "TRANSFER",
  paidAt: unknown,
) => {
  let updated = 0;
  for (const id of ids) {
    const record = records.find((item) => item.id === id);
    if (!record || record.isStaffPaid) continue;
    record.isStaffPaid = true;
    record.staffPaymentMethod = method;
    record.staffPaidAt = paidAt;
    updated += 1;
  }
  emitAll();
  return updated;
};

export const addDispatch = async (data: Partial<DispatchRecord> & { date: string }) => {
  await simulateSave();
  const id = dispatchDocId(
    FIXED_UID,
    data.date,
    data.staffName || "",
    new Date(data.startTime?.toDate ? data.startTime.toDate() : data.startTime),
    new Date(data.endTime?.toDate ? data.endTime.toDate() : data.endTime),
  );
  const draft = {
    id,
    uid: "sample",
    createdAt: previewStamp(new Date().toISOString()),
    durationHours: 0,
    totalAmount: 0,
    commission: 0,
    staffPayment: 0,
    paymentMethod: "UNPAID",
    systemType: "TABLE",
    staffName: "",
    establishmentName: "",
    startTime: previewStamp(new Date().toISOString()),
    endTime: previewStamp(new Date().toISOString()),
    ...data,
  } as DispatchRecord;
  const existing = records.filter(
    (record) => record.staffName === draft.staffName && record.date === draft.date,
  );
  const { money, staffId } = priceSampleRecord(draft, existing);
  records.unshift({
    ...draft,
    durationHours: money.durationHours,
    totalAmount: money.totalAmount,
    commission: money.commission,
    staffPayment: money.staffPayment,
    ...(staffId ? { staffId } : {}),
  });
  repriceSampleStaffDate(draft.staffName, draft.date);
  emitAll();
  return id;
};

export const deleteDispatch = async (id: string): Promise<Record<string, any> | undefined> => {
  await simulateSave();
  const index = records.findIndex((record) => record.id === id);
  const [removed] = index >= 0 ? records.splice(index, 1) : [];
  emitAll();
  return removed;
};

export const undoStaffAction = async (plan: UndoPlan): Promise<UndoResult> => {
  const result: UndoResult = { undone: [], blocked: [] };
  const day = ensureAttendance(plan.date);
  for (const item of plan.items) {
    try {
      await simulateSave();
    } catch {
      result.blocked.push({ name: item.name, reason: "연결 문제로 확인하지 못했습니다", retry: true });
      continue;
    }
    const recordId =
      item.kind === "off" ? undefined : item.kind === "bounce" ? item.removed?.id : item.recordId;
    const index = records.findIndex((record) => record.id === recordId);
    const record = records[index];
    const bounceIndex =
      item.kind === "bounce" ? bounced.findIndex((entry) => entry.id === item.bounceId) : -1;
    const reason = undoBlockedReason(item, {
      attendance: day,
      record,
      bounce: bounced[bounceIndex],
      others: records.filter(
        (entry) =>
          entry.date === plan.date && entry.staffName === item.name && entry.id !== recordId,
      ),
    });
    if (reason) {
      result.blocked.push({ name: item.name, reason });
      continue;
    }
    if (item.kind === "off") {
      day.offStaffIds = day.offStaffIds.filter((id) => id !== item.staffId);
      delete day.offTimes[item.staffId];
    } else {
      if (item.kind === "finish") records[index] = { ...record, endTime: record.startTime };
      if (item.kind === "progress") records.splice(index, 1);
      if (item.kind === "bounce") {
        bounced.splice(bounceIndex, 1);
        if (item.removed) records.unshift(item.removed.data as DispatchRecord);
      }
      if (item.kind !== "finish" && item.choice) {
        day.activeChoices[item.choice.key] = item.choice.value;
      }
    }
    result.undone.push(item.name);
  }
  emitAll();
  return result;
};

export const addBouncedRecord = async (data: Omit<BouncedRecord, "id" | "createdAt" | "uid">) => {
  await simulateSave();
  const id = `bounce-${Date.now()}-${bounced.length + 1}`;
  bounced.push({
    ...data,
    id,
    uid: "sample",
    createdAt: previewStamp(new Date().toISOString()),
  });
  emitAll();
  return id;
};

export const deleteBouncedRecord = async (id: string) => {
  const index = bounced.findIndex((record) => record.id === id);
  if (index >= 0) bounced.splice(index, 1);
  emitAll();
};

export const addStaff = async (
  name: string,
  type: StaffType = "COFFEE",
  employmentType?: "DIRECT" | "DELEGATED",
) => {
  staff.push({
    id: `staff-${staff.length + 1}`,
    name: name.trim(),
    active: true,
    uid: "sample",
    createdAt: previewStamp(new Date().toISOString()),
    type,
    employmentType,
  });
  emitAll();
};

export const updateStaff = async (id: string, data: Partial<Staff>) => {
  const person = staff.find((item) => item.id === id);
  if (person) Object.assign(person, data);
  emitAll();
};

export const applyHopperTcRate = async (
  staffId: string,
  rate: HopperTcRate,
  effectiveDate: string,
) => {
  const person = staff.find((item) => item.id === staffId);
  if (!person) throw new Error("직원을 찾을 수 없습니다.");
  if (person.type !== "HOPPER") {
    throw new Error("하퍼 직원만 TC 단가를 지정할 수 있습니다.");
  }
  Object.assign(person, nextHopperTcRateHistory(person, rate, effectiveDate));
  const names = new Set(
    [person.name, ...(person.previousNames || [])].map((name) => name.trim()).filter(Boolean),
  );
  const dates = new Set(
    records
      .filter(
        (record) =>
          record.systemType === "HOPPER" &&
          record.date >= effectiveDate &&
          (record.staffId === staffId || (!record.staffId && names.has(record.staffName))),
      )
      .map((record) => `${record.staffName}___${record.date}`),
  );
  dates.forEach((key) => {
    const [staffName, date] = key.split("___");
    repriceSampleStaffDate(staffName, date);
  });
  emitAll();
};

export const deleteStaff = async (id: string) => {
  const index = staff.findIndex((item) => item.id === id);
  if (index >= 0) staff.splice(index, 1);
  emitAll();
};

export const addEstablishment = async (name: string) => {
  establishments.push({ id: `est-${establishments.length + 1}`, name });
  emitAll();
};

export const deleteEstablishment = async (id: string) => {
  const index = establishments.findIndex((item) => item.id === id);
  if (index >= 0) establishments.splice(index, 1);
  emitAll();
};

function ensureAttendance(date: string) {
  if (!attendance.has(date)) {
    attendance.set(date, {
      staffIds: [],
      offStaffIds: [],
      checkInTimes: {},
      offTimes: {},
      manualDailyProfits: {},
      activeChoices: {},
    });
  }
  return attendance.get(date)!;
}

export const updateAttendance = async (
  date: string,
  staffIds: string[],
  offStaffIds: string[] = [],
  offTimes: Record<string, ReturnType<typeof previewStamp>> = {},
  customCheckInTimes?: Record<string, ReturnType<typeof previewStamp>>,
  manualDailyProfits?: Record<string, number>,
  activeChoices?: Record<string, ActiveChoice>,
  intent: { removeStaffIds?: string[]; removeOffStaffIds?: string[] } = {},
) => {
  await simulateSave();
  const day = ensureAttendance(date);
  // 실제 저장과 같이 넘긴 사람만 더하고, 지우라고 한 사람만 뺀다.
  const removeStaff = intent.removeStaffIds || [];
  const removeOff = [...(intent.removeOffStaffIds || []), ...removeStaff];
  day.staffIds = [...new Set([...day.staffIds, ...staffIds])].filter(
    (id) => !removeStaff.includes(id),
  );
  day.offStaffIds = [...new Set([...day.offStaffIds, ...offStaffIds])].filter(
    (id) => !removeOff.includes(id),
  );
  day.offTimes = { ...day.offTimes, ...offTimes };
  removeOff.forEach((id) => delete day.offTimes[id]);
  if (customCheckInTimes) day.checkInTimes = { ...day.checkInTimes, ...customCheckInTimes };
  if (manualDailyProfits) day.manualDailyProfits = manualDailyProfits;
  if (activeChoices) day.activeChoices = activeChoices;
  emitAll();
};

export const updateActiveChoices = async (
  _date: string,
  choices: Record<string, ActiveChoice>,
) => {
  const day = ensureAttendance(_date);
  day.activeChoices = choices;
  emitAll();
};

export const setActiveChoicesMultiple = async (
  date: string,
  staffNames: string[],
  establishmentName: string,
  choiceTime: string,
) => {
  await simulateSave();
  const day = ensureAttendance(date);
  for (const name of staffNames) {
    day.activeChoices[name] = { establishmentName, choiceTime };
  }
  emitAll();
};

export const removeActiveChoicesMultiple = async (date: string, names: string[]) => {
  await simulateSave();
  const day = ensureAttendance(date);
  for (const name of names) delete day.activeChoices[name];
  emitAll();
};

export const updateManualDailyProfit = async (
  staffName: string,
  date: string,
  amount: number | null,
) => {
  const day = ensureAttendance(date);
  if (amount === null) delete day.manualDailyProfits[staffName];
  else day.manualDailyProfits[staffName] = amount;
  emitAll();
};

export const updateManualDailyProfitsMultiple = async (
  profits: Record<string, number | null>,
  date: string,
) => {
  const day = ensureAttendance(date);
  for (const [name, amount] of Object.entries(profits)) {
    if (amount === null) delete day.manualDailyProfits[name];
    else day.manualDailyProfits[name] = amount;
  }
  emitAll();
};
