import { 
  collection, 
  addDoc, 
  updateDoc,
  query, 
  where, 
  onSnapshot, 
  orderBy, 
  Timestamp,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  setDoc,
  getDocs,
  getDocsFromServer,
  FieldPath,
  arrayUnion,
  arrayRemove,
  deleteField,
  FieldValue,
  runTransaction,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase';
import { deferWhileCollectTyping } from '../lib/collectTypingGate';
import type {
  BulkCollectionOperation,
  BulkCollectionSaveResult,
  BulkCollectBackup,
} from '../lib/bulkCollect';
import {
  BULK_COLLECT_BACKUP_COLLECTION,
  commitBulkCollectionPlan,
  commitBulkCollectRestore,
  planBulkCollectionWrites,
} from '../lib/bulkCollect';
import { dispatchDocId } from '../lib/pendingActions';
import {
  undoBlockedReason,
  type UndoItem,
  type UndoPlan,
  type UndoResult,
} from '../lib/undoAction';
import { DispatchRecord, BouncedRecord, SystemType, StaffType, ActiveChoice, Staff } from '../types';
import {
  assignedHopperHourlyRate,
  collectedAmountPatchAfterHopperReprice,
  nextHopperTcRateHistory,
  resolveStaffForDispatch,
  type HopperTcRate,
} from '../lib/hopperTcRate';
import {
  buildActiveChoiceFieldWrites,
  isMissingDocumentError,
  type ActiveChoiceFieldWrite,
} from '../lib/activeChoiceWrite';
import {
  calculateDispatchMoney,
  planNewTableRebalance,
  TABLE_NEW_RULE_START_DATE,
  usesNewTablePricing,
  type DispatchMoney,
} from '../lib/dispatchPricing';

const COLLECTION_NAME = 'dispatches';
const BOUNCED_COLLECTION = 'bounced_records';
const STAFF_COLLECTION = 'staff';
const ATTENDANCE_COLLECTION = 'attendance';
const ESTABLISHMENT_COLLECTION = 'establishments';
export const FIXED_UID = 'office_admin';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

/**
 * Recursively removes any `undefined` values from objects and arrays so Firestore
 * does not throw 'Unsupported field value: undefined' errors.
 */
export const sanitizeForFirestore = <T>(obj: T): T => {
  if (obj === null || obj === undefined) {
    return obj;
  }
  // Preserve Timestamps, JS Dates and Firestore sentinels (deleteField / arrayUnion ...)
  if (
    typeof obj === 'object' &&
    (obj instanceof Timestamp ||
      obj instanceof Date ||
      obj instanceof FieldValue ||
      (typeof (obj as any).toDate === 'function' && typeof (obj as any).seconds === 'number'))
  ) {
    return obj;
  }
  if (Array.isArray(obj)) {
    return obj
      .map((item) => sanitizeForFirestore(item))
      .filter((item) => item !== undefined) as unknown as T;
  }
  if (typeof obj === 'object') {
    const cleanObj: Record<string, any> = {};
    for (const [key, value] of Object.entries(obj)) {
      if (value !== undefined) {
        const cleanedValue = sanitizeForFirestore(value);
        if (cleanedValue !== undefined) {
          cleanObj[key] = cleanedValue;
        }
      }
    }
    return cleanObj as T;
  }
  return obj;
};

function getErrorInfo(error: unknown, operationType: OperationType, path: string | null) {
  return {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: FIXED_UID,
      email: 'no-auth',
      emailVerified: true,
      isAnonymous: true,
      tenantId: '',
      providerInfo: []
    },
    operationType,
    path
  };
}

function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo = getErrorInfo(error, operationType, path);
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export const testConnection = async () => {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error("Please check your Firebase configuration.");
    }
  }
};

export const checkTimeOverlap = (records: DispatchRecord[], staffName: string, startTime: Date, endTime: Date, excludeIds?: string | string[]) => {
  const excludeIdsArray = Array.isArray(excludeIds) ? excludeIds : (excludeIds ? [excludeIds] : []);
  const isNewOngoing = startTime.getTime() === endTime.getTime();
  
  return records.some(record => {
    if (record.id && excludeIdsArray.includes(record.id)) return false;
    if (record.staffName !== staffName) return false;
    
    const rStart = record.startTime.toDate ? record.startTime.toDate() : new Date(record.startTime);
    const rEnd = record.endTime.toDate ? record.endTime.toDate() : new Date(record.endTime);
    const isExistingOngoing = rStart.getTime() === rEnd.getTime();

    if (isExistingOngoing) {
      return isNewOngoing || endTime > rStart;
    }
    if (isNewOngoing) {
      return rEnd > startTime;
    }
    return (startTime < rEnd) && (endTime > rStart);
  });
};

// Staff Management
export const addStaff = async (
  name: string,
  type: StaffType = 'COFFEE',
  employmentType?: "DIRECT" | "DELEGATED",
) => {
  try {
    const trimmed = (name || '').trim();
    const cleanNoSpace = trimmed.replace(/\s+/g, '');
    const autoEmpType: "DIRECT" | "DELEGATED" = cleanNoSpace.length <= 4 ? "DIRECT" : "DELEGATED";

    await addDoc(collection(db, STAFF_COLLECTION), {
      name: trimmed,
      active: true,
      uid: FIXED_UID,
      createdAt: Timestamp.now(),
      type,
      employmentType: employmentType || autoEmpType,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, STAFF_COLLECTION);
  }
};

/**
 * 과거에 직원 문서에 따로 저장되던 `office`(소속 사무실) 필드가 아직 있는지.
 * 소속은 이름 접미 자동 판별만 쓰므로, 이 필드가 있으면 값과 관계없이 삭제 대상이다.
 */
export function staffRecordHasStoredOffice(record: object): boolean {
  return Object.prototype.hasOwnProperty.call(record, "office");
}

let officeCleanupInFlight = false;
const officeCleanupDoneIds = new Set<string>();

/**
 * 직원 문서의 `office` 필드만 삭제한다. 다른 필드는 건드리지 않는다.
 * 필드가 없는 문서와 이번 실행에서 이미 지운 문서는 건너뛰므로 반복 호출해도 추가 쓰기가 없다.
 */
export async function clearObsoleteStaffOfficeFields(
  staffList: Array<{ id?: string }>,
): Promise<void> {
  if (officeCleanupInFlight) return;
  const targets = staffList.filter(
    (staff) =>
      typeof staff.id === "string" &&
      staff.id.length > 0 &&
      !officeCleanupDoneIds.has(staff.id) &&
      staffRecordHasStoredOffice(staff),
  );
  if (targets.length === 0) return;

  officeCleanupInFlight = true;
  try {
    const CHUNK = 400;
    for (let i = 0; i < targets.length; i += CHUNK) {
      const chunk = targets.slice(i, i + CHUNK);
      let committed = false;
      let lastError: unknown;
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          const batch = writeBatch(db);
          for (const staff of chunk) {
            batch.update(doc(db, STAFF_COLLECTION, staff.id!), {
              office: deleteField(),
            });
          }
          await batch.commit();
          committed = true;
          break;
        } catch (error) {
          lastError = error;
        }
      }
      if (committed) {
        for (const staff of chunk) officeCleanupDoneIds.add(staff.id!);
      } else if (lastError) {
        console.error("소속 사무실(office) 필드 정리 실패", lastError);
      }
    }
  } finally {
    officeCleanupInFlight = false;
  }
}

export const updateStaff = async (id: string, data: Partial<any>) => {
  try {
    // 1. 이름 변경 여부 확인을 위해 기존 직원 정보 가져오기
    const staffDocRef = doc(db, STAFF_COLLECTION, id);
    const staffSnapshot = await getDoc(staffDocRef);
    
    let oldName = '';
    let nameChanged = false;
    let existingPreviousNames: string[] = [];
    
    if (staffSnapshot.exists()) {
      const oldData = staffSnapshot.data();
      oldName = oldData.name;
      existingPreviousNames = oldData.previousNames || [];
      if (data.name && data.name.trim() !== oldName.trim()) {
        nameChanged = true;
      }
    }
    
    // Prepare update payload. 소속 사무실(office)은 더 이상 저장하지 않는다.
    const updatePayload = { ...data };
    if (
      Object.prototype.hasOwnProperty.call(updatePayload, "office") &&
      !(updatePayload.office instanceof FieldValue)
    ) {
      updatePayload.office = deleteField();
    }
    if (nameChanged && oldName) {
      const updatedPreviousNames = Array.from(new Set([
        ...existingPreviousNames,
        oldName,
        oldName.trim()
      ])).filter(Boolean);
      updatePayload.previousNames = updatedPreviousNames;
    }
    
    // 2. 직원 정보 업데이트
    await updateDoc(staffDocRef, updatePayload);
    
    // 3. 직원 이름이 실제로 변경된 경우, 연관 데이터(dispatches의 staffName, attendance의 manualDailyProfits)를 안전하게 업데이트
    if (nameChanged && oldName) {
      const newName = data.name.trim();
      
      // Let's search for dispatches of oldName or oldName.trim()
      const namesToFind = Array.from(new Set([oldName, oldName.trim()])).filter(Boolean);
      
      for (const targetName of namesToFind) {
        // A. dispatches 내의 해당 직원의 기록들을 찾아 모두 업데이트
        const dispatchesQuery = query(
          collection(db, COLLECTION_NAME),
          where('uid', '==', FIXED_UID),
          where('staffName', '==', targetName)
        );
        const dispatchesSnapshot = await getDocs(dispatchesQuery);
        
        if (!dispatchesSnapshot.empty) {
          const docs = dispatchesSnapshot.docs;
          const batchSize = 100;
          for (let i = 0; i < docs.length; i += batchSize) {
            const chunk = docs.slice(i, i + batchSize);
            await Promise.all(chunk.map(doc => 
              updateDoc(doc.ref, { staffName: newName })
            ));
          }
        }
      }
      
      // B. attendance 내의 manualDailyProfits 기입 정보 업데이트
      const attendanceQuery = query(
        collection(db, ATTENDANCE_COLLECTION),
        where('uid', '==', FIXED_UID)
      );
      const attendanceSnapshot = await getDocs(attendanceQuery);
      
      if (!attendanceSnapshot.empty) {
        await Promise.all(attendanceSnapshot.docs.map(async (doc) => {
          const attData = doc.data();
          const manualDailyProfits = attData.manualDailyProfits || {};
          let updated = false;
          const updatedProfits = { ...manualDailyProfits };
          
          for (const targetName of namesToFind) {
            if (Object.prototype.hasOwnProperty.call(updatedProfits, targetName)) {
              const val = updatedProfits[targetName];
              delete updatedProfits[targetName];
              updatedProfits[newName] = val;
              updated = true;
            }
          }
          
          if (updated) {
            await updateDoc(doc.ref, { manualDailyProfits: updatedProfits });
          }
        }));
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${STAFF_COLLECTION}/${id}`);
  }
};

/**
 * 하퍼 직원 문서에 TC 단가를 저장하고, 적용 시작일 이후의 그 직원 기록만 다시 계산한다.
 * 이미 받은 수금액과 지급 완료 표시는 유지한다.
 */
export const applyHopperTcRate = async (
  staffId: string,
  rate: HopperTcRate,
  effectiveDate: string,
) => {
  try {
    const staffDocRef = doc(db, STAFF_COLLECTION, staffId);
    const staffSnapshot = await getDoc(staffDocRef);
    if (!staffSnapshot.exists()) {
      throw new Error('직원을 찾을 수 없습니다.');
    }
    const staff = { id: staffId, ...staffSnapshot.data() } as Staff;
    if (staff.type !== 'HOPPER') {
      throw new Error('하퍼 직원만 TC 단가를 지정할 수 있습니다.');
    }
    const next = nextHopperTcRateHistory(staff, rate, effectiveDate);
    await updateDoc(staffDocRef, next);
    cachedStaffForRates = cachedStaffForRates.some((person) => person.id === staffId)
      ? cachedStaffForRates.map((person) =>
          person.id === staffId ? { ...person, ...next } : person,
        )
      : [...cachedStaffForRates, { ...staff, ...next }];

    const names = Array.from(
      new Set(
        [staff.name, ...(staff.previousNames || [])]
          .map((name) => (name || '').trim())
          .filter(Boolean),
      ),
    );
    const dates = new Set<string>();
    for (const name of names) {
      const snapshot = await getDocs(
        query(
          collection(db, COLLECTION_NAME),
          where('uid', '==', FIXED_UID),
          where('staffName', '==', name),
        ),
      );
      snapshot.docs.forEach((docSnap) => {
        const record = docSnap.data() as DispatchRecord;
        if (record.systemType !== 'HOPPER') return;
        if (record.date < effectiveDate) return;
        if (record.staffId && record.staffId !== staffId) return;
        dates.add(record.date);
      });
    }
    for (const date of dates) {
      for (const name of names) {
        await syncStaffDailyStats(name, date);
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${STAFF_COLLECTION}/${staffId}`);
  }
};

export const deleteStaff = async (id: string) => {
  try {
    await deleteDoc(doc(db, STAFF_COLLECTION, id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${STAFF_COLLECTION}/${id}`);
  }
};

export const subscribeToStaff = (callback: (staff: any[]) => void, onError?: (error: Error) => void) => {
  const q = query(
    collection(db, STAFF_COLLECTION),
    where('uid', '==', FIXED_UID),
    orderBy('name', 'asc')
  );
  return onSnapshot(q, (snapshot) => {
    deferWhileCollectTyping("staff", () => {
      const staff = snapshot.docs.map(docSnap => ({ id: docSnap.id, ...docSnap.data() }));
      rememberStaffForRates(staff as Staff[]);
      callback(staff);
      void clearObsoleteStaffOfficeFields(staff);
    });
  }, (error) => {
    if (onError) onError(error);
    const errInfo = getErrorInfo(error, OperationType.LIST, STAFF_COLLECTION);
    console.error('Firestore Subscription Error: ', JSON.stringify(errInfo));
  });
};

// Attendance Management
/**
 * 출근부는 여러 화면/기기가 동시에 수정하므로 문서 전체를 덮어쓰지 않는다.
 * 명단에서 빼는 동작은 반드시 `intent`로 명시해야 하며, 그 외에는 어떤 인원도 사라지지 않는다.
 */
export const updateAttendance = async (
  date: string,
  staffIds: string[],
  offStaffIds: string[] = [],
  offTimes: Record<string, any> = {},
  customCheckInTimes?: Record<string, any>,
  manualDailyProfits?: Record<string, number>,
  activeChoices?: Record<string, ActiveChoice>,
  intent: { removeStaffIds?: string[]; removeOffStaffIds?: string[] } = {}
) => {
  const id = `${FIXED_UID}_${date}`;
  try {
    const docRef = doc(db, ATTENDANCE_COLLECTION, id);
    const removeStaffIds = intent.removeStaffIds || [];
    const removeOffStaffIds = Array.from(
      new Set([...(intent.removeOffStaffIds || []), ...removeStaffIds])
    );

    let existingCheckInTimes: Record<string, any> = {};
    try {
      const existingDoc = await getDoc(docRef);
      if (existingDoc.exists()) {
        existingCheckInTimes = existingDoc.data().checkInTimes || {};
      }
    } catch {
      // 조회에 실패해도 기존 값을 지우지 않고 그대로 둔다.
    }

    if (removeStaffIds.length > 0 || removeOffStaffIds.length > 0) {
      const removal: Record<string, any> = { date, uid: FIXED_UID };
      const clearedCheckIns: Record<string, any> = {};
      const clearedOffTimes: Record<string, any> = {};

      if (removeStaffIds.length > 0) {
        removal.staffIds = arrayRemove(...removeStaffIds);
        removeStaffIds.forEach(sid => { clearedCheckIns[sid] = deleteField(); });
      }
      if (removeOffStaffIds.length > 0) {
        removal.offStaffIds = arrayRemove(...removeOffStaffIds);
        removeOffStaffIds.forEach(sid => { clearedOffTimes[sid] = deleteField(); });
      }
      if (Object.keys(clearedCheckIns).length > 0) removal.checkInTimes = clearedCheckIns;
      if (Object.keys(clearedOffTimes).length > 0) removal.offTimes = clearedOffTimes;

      await setDoc(docRef, removal, { merge: true });
    }

    const keptStaffIds = staffIds.filter(sid => !removeStaffIds.includes(sid));
    const keptOffStaffIds = offStaffIds.filter(
      sid => !removeOffStaffIds.includes(sid) && !removeStaffIds.includes(sid)
    );

    const payload: Record<string, any> = { date, uid: FIXED_UID };
    if (keptStaffIds.length > 0) payload.staffIds = arrayUnion(...keptStaffIds);
    if (keptOffStaffIds.length > 0) payload.offStaffIds = arrayUnion(...keptOffStaffIds);

    // 출근 시각은 새로 등록된 인원에게만 부여하고, 이미 기록된 시각은 건드리지 않는다.
    const nextCheckInTimes: Record<string, any> = {};
    keptStaffIds.forEach(sid => {
      const custom = customCheckInTimes ? customCheckInTimes[sid] : undefined;
      if (custom) {
        nextCheckInTimes[sid] = custom;
      } else if (!existingCheckInTimes[sid]) {
        nextCheckInTimes[sid] = Timestamp.now();
      }
    });
    if (Object.keys(nextCheckInTimes).length > 0) payload.checkInTimes = nextCheckInTimes;

    const nextOffTimes: Record<string, any> = {};
    keptOffStaffIds.forEach(sid => {
      if (offTimes[sid]) nextOffTimes[sid] = offTimes[sid];
    });
    if (Object.keys(nextOffTimes).length > 0) payload.offTimes = nextOffTimes;

    if (manualDailyProfits) payload.manualDailyProfits = manualDailyProfits;
    if (activeChoices !== undefined) payload.activeChoices = sanitizeForFirestore(activeChoices);

    await setDoc(docRef, payload, { merge: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, ATTENDANCE_COLLECTION);
  }
};

export const updateActiveChoices = async (
  date: string,
  activeChoices: Record<string, ActiveChoice>
) => {
  const id = `${FIXED_UID}_${date}`;
  try {
    const docRef = doc(db, ATTENDANCE_COLLECTION, id);
    const existingDoc = await getDoc(docRef);
    if (existingDoc.exists()) {
      await updateDoc(docRef, {
        activeChoices: sanitizeForFirestore(activeChoices),
      });
    } else {
      await setDoc(docRef, {
        date,
        activeChoices: sanitizeForFirestore(activeChoices),
        uid: FIXED_UID,
      }, { merge: true });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${ATTENDANCE_COLLECTION}/${id}`);
  }
};

async function writeActiveChoiceFields(
  date: string,
  writes: ActiveChoiceFieldWrite[],
  missingDocData: Record<string, unknown> | null,
) {
  if (writes.length === 0) return;
  const id = `${FIXED_UID}_${date}`;
  const docRef = doc(db, ATTENDANCE_COLLECTION, id);
  const [first, ...rest] = writes;
  try {
    try {
      // 맵 전체를 다시 쓰지 않는다. 이름에 '.' 이 있어도 그 키만 갱신된다.
      await updateDoc(
        docRef,
        first.path,
        first.value,
        ...rest.flatMap((write) => [write.path, write.value]),
      );
    } catch (error) {
      if (!isMissingDocumentError(error)) throw error;
      // 문서가 없으면 예전과 같이 만들지 않거나, 해당 초이스만 담아 만든다.
      if (!missingDocData) return;
      await setDoc(docRef, missingDocData, { merge: true });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${ATTENDANCE_COLLECTION}/${id}`);
  }
}

export const setActiveChoicesMultiple = async (
  date: string,
  staffNames: string[],
  establishmentName: string,
  choiceTime: string
) => {
  const activeChoices: Record<string, ActiveChoice> = {};
  staffNames.forEach((name) => {
    activeChoices[name] = sanitizeForFirestore({
      establishmentName,
      choiceTime,
      createdAt: Timestamp.now(),
    });
  });
  await writeActiveChoiceFields(
    date,
    buildActiveChoiceFieldWrites(
      Object.entries(activeChoices).map(([name, value]) => ({ name, value })),
    ),
    {
      date,
      activeChoices,
      uid: FIXED_UID,
    },
  );
};

export const removeActiveChoicesMultiple = async (
  date: string,
  staffNames: string[]
) => {
  await writeActiveChoiceFields(
    date,
    buildActiveChoiceFieldWrites(
      staffNames.map((name) => ({ name, value: deleteField() })),
    ),
    null,
  );
};

export const updateManualDailyProfit = async (staffName: string, date: string, amount: number | null) => {
  const id = `${FIXED_UID}_${date}`;
  try {
    const docRef = doc(db, ATTENDANCE_COLLECTION, id);
    const existingDoc = await getDoc(docRef);
    
    let manualDailyProfits = {};
    if (existingDoc.exists()) {
      manualDailyProfits = existingDoc.data().manualDailyProfits || {};
    }
    
    if (amount === null) {
      delete (manualDailyProfits as any)[staffName];
    } else {
      (manualDailyProfits as any)[staffName] = amount;
    }
    
    if (existingDoc.exists()) {
      await updateDoc(docRef, { manualDailyProfits });
    } else {
      await setDoc(docRef, {
        date,
        manualDailyProfits,
        uid: FIXED_UID
      }, { merge: true });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${ATTENDANCE_COLLECTION}/${id}`);
  }
};

export const updateManualDailyProfitsMultiple = async (
  updates: Record<string, number | null>,
  date: string
) => {
  const id = `${FIXED_UID}_${date}`;
  try {
    const docRef = doc(db, ATTENDANCE_COLLECTION, id);
    const existingDoc = await getDoc(docRef);
    
    let manualDailyProfits: Record<string, number> = {};
    if (existingDoc.exists()) {
      manualDailyProfits = { ...(existingDoc.data().manualDailyProfits || {}) };
    }
    
    Object.entries(updates).forEach(([staffName, amount]) => {
      if (amount === null) {
        delete manualDailyProfits[staffName];
      } else {
        manualDailyProfits[staffName] = amount;
      }
    });
    
    if (existingDoc.exists()) {
      await updateDoc(docRef, { manualDailyProfits });
    } else {
      await setDoc(docRef, {
        date,
        manualDailyProfits,
        uid: FIXED_UID
      }, { merge: true });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${ATTENDANCE_COLLECTION}/${id}`);
  }
};

export const subscribeToAttendance = (date: string, callback: (data: { staffIds: string[], offStaffIds: string[], checkInTimes?: Record<string, any>, offTimes?: Record<string, any>, manualDailyProfits?: Record<string, number>, activeChoices?: Record<string, ActiveChoice> }) => void, onError?: (error: Error) => void, onSync?: (synced: boolean) => void) => {
  const id = `${FIXED_UID}_${date}`;
  let delivered: string | undefined;
  return onSnapshot(doc(db, ATTENDANCE_COLLECTION, id), { includeMetadataChanges: true }, (doc) => {
    onSync?.(!doc.metadata.fromCache);
    // 연결 상태만 바뀐 알림이면 같은 내용을 다시 그리지 않는다.
    const content = JSON.stringify(doc.data() ?? null);
    if (content === delivered) return;
    delivered = content;
    deferWhileCollectTyping("attendance", () => {
      if (doc.exists()) {
        const data = doc.data();
        callback({
          staffIds: data.staffIds || [],
          offStaffIds: data.offStaffIds || [],
          checkInTimes: data.checkInTimes || {},
          offTimes: data.offTimes || {},
          manualDailyProfits: data.manualDailyProfits || {},
          activeChoices: data.activeChoices || {},
        });
      } else {
        callback({ staffIds: [], offStaffIds: [], checkInTimes: {}, offTimes: {}, manualDailyProfits: {}, activeChoices: {} });
      }
    });
  }, (error) => {
    if (onError) onError(error);
    const errInfo = getErrorInfo(error, OperationType.GET, ATTENDANCE_COLLECTION);
    console.error('Firestore Subscription Error: ', JSON.stringify(errInfo));
  });
};

export const subscribeToWeeklyAttendance = (
  startDate: string,
  endDate: string,
  callback: (attendanceList: Array<{ date: string; staffIds: string[]; checkInTimes?: Record<string, any> }>) => void,
  onError?: (error: Error) => void
) => {
  const q = query(
    collection(db, ATTENDANCE_COLLECTION),
    where('uid', '==', FIXED_UID),
    where('date', '>=', startDate),
    where('date', '<=', endDate)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      deferWhileCollectTyping("weekly-attendance", () => {
        const data = snapshot.docs.map((doc) => ({
          id: doc.id,
          date: doc.data().date,
          staffIds: doc.data().staffIds || [],
          checkInTimes: doc.data().checkInTimes || {},
        }));
        callback(data);
      });
    },
    (error) => {
      if (onError) onError(error);
      const errInfo = getErrorInfo(error, OperationType.LIST, ATTENDANCE_COLLECTION);
      console.error('Firestore Weekly Attendance Subscription Error: ', JSON.stringify(errInfo));
    }
  );
};

// Establishment Management
export const addEstablishment = async (name: string) => {
  try {
    const q = query(
      collection(db, ESTABLISHMENT_COLLECTION),
      where('uid', '==', FIXED_UID),
      where('name', '==', name)
    );
    const snapshot = await getDocs(q);
    if (!snapshot.empty) return;

    await addDoc(collection(db, ESTABLISHMENT_COLLECTION), {
      name,
      uid: FIXED_UID,
      createdAt: Timestamp.now()
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, ESTABLISHMENT_COLLECTION);
  }
};

export const subscribeToEstablishments = (callback: (establishments: any[]) => void, onError?: (error: Error) => void) => {
  const q = query(
    collection(db, ESTABLISHMENT_COLLECTION),
    where('uid', '==', FIXED_UID),
    orderBy('name', 'asc')
  );
  return onSnapshot(q, (snapshot) => {
    deferWhileCollectTyping("establishments", () => {
      callback(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
    });
  }, (error) => {
    if (onError) onError(error);
    const errInfo = getErrorInfo(error, OperationType.LIST, ESTABLISHMENT_COLLECTION);
    console.error('Firestore Subscription Error: ', JSON.stringify(errInfo));
  });
};

export const deleteEstablishment = async (id: string) => {
  try {
    await deleteDoc(doc(db, ESTABLISHMENT_COLLECTION, id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${ESTABLISHMENT_COLLECTION}/${id}`);
  }
};

const toFirestoreStats = (money: DispatchMoney) => ({
  durationHours: money.durationHours,
  totalAmount: money.totalAmount,
  commission: money.commission,
  staffPayment: money.staffPayment,
  tip: money.tip,
  date: money.date,
  startTime: Timestamp.fromDate(money.startTime),
  endTime: Timestamp.fromDate(money.endTime),
});

let cachedStaffForRates: Staff[] = [];

export function rememberStaffForRates(staffList: Staff[]) {
  cachedStaffForRates = staffList;
}

async function loadStaffForRates(): Promise<Staff[]> {
  if (cachedStaffForRates.length > 0) return cachedStaffForRates;
  const snapshot = await getDocs(
    query(collection(db, STAFF_COLLECTION), where('uid', '==', FIXED_UID)),
  );
  cachedStaffForRates = snapshot.docs.map(
    (docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Staff,
  );
  return cachedStaffForRates;
}

function withAssignedHopperRate<T extends {
  staffId?: string;
  staffName: string;
  date: string;
  systemType?: SystemType;
}>(record: T, staffList: Staff[]): T & { hopperHourlyRate: number; staffId?: string } {
  const staff = resolveStaffForDispatch(staffList, record);
  return {
    ...record,
    staffId: record.staffId || staff?.id,
    hopperHourlyRate: assignedHopperHourlyRate(staffList, {
      ...record,
      staffId: record.staffId || staff?.id,
    }),
  };
}

const calculateDispatchStats = (
  data: {
    id?: string;
    startTime: any;
    endTime: any;
    systemType: SystemType;
    isBanti?: boolean;
    isNoBanti?: boolean;
    isRoundUp?: boolean;
    isRoundDownHalf?: boolean;
    isRoundDownFull?: boolean;
    extraFullUnits?: number;
    staffName: string;
    staffId?: string;
    date: string;
    tip?: number;
    durationHours?: number;
    commission?: number;
    totalAmount?: number;
    staffPayment?: number;
    hopperHourlyRate?: number;
  },
  existingRecords: DispatchRecord[],
  staffList: Staff[] = cachedStaffForRates,
) => {
  const priced = withAssignedHopperRate(data, staffList);
  const existing = existingRecords.map((record) =>
    withAssignedHopperRate(record, staffList),
  );
  return toFirestoreStats(calculateDispatchMoney(priced, existing));
};

const legacyStatsChanged = (
  record: DispatchRecord,
  stats: ReturnType<typeof calculateDispatchStats>,
) => (
  Math.abs(stats.durationHours - (record.durationHours || 0)) > 0.01 ||
  stats.totalAmount !== record.totalAmount ||
  stats.commission !== record.commission ||
  stats.staffPayment !== record.staffPayment
);

export const syncStaffDailyStats = async (staffName: string, date: string) => {
  try {
    const staffList = await loadStaffForRates();
    const q = query(
      collection(db, COLLECTION_NAME),
      where('uid', '==', FIXED_UID),
      where('staffName', '==', staffName),
      where('date', '==', date),
      orderBy('startTime', 'asc')
    );
    const snapshot = await getDocs(q);
    const records = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as DispatchRecord));

    // 새 커피 규칙은 같은 날 기록의 수수료를 시간 기준으로 다시 나눈 뒤 한 번에 고친다.
    // 12월 6일 이전 기록과 하퍼/퍼블릭은 이 배치에 넣지 않는다.
    // 하퍼·퍼블릭 금액은 아래 기존 재계산에서 날짜별 단가로 다시 맞춘다.
    const newRulePatches = planNewTableRebalance(records).filter((patch) => {
      const stored = records.find((record) => record.id === patch.id);
      return !!stored && usesNewTablePricing(stored.date, stored.systemType) && stored.date >= TABLE_NEW_RULE_START_DATE;
    });
    if (newRulePatches.length > 0) {
      const batch = writeBatch(db);
      newRulePatches.forEach((patch) => {
        batch.update(doc(db, COLLECTION_NAME, patch.id), toFirestoreStats(patch.money));
      });
      await batch.commit();
    }

    for (let i = 0; i < records.length; i++) {
      const r = records[i];
      if (usesNewTablePricing(r.date, r.systemType)) continue;
      const previousRecords = records.slice(0, i);
      const newStats = calculateDispatchStats(r as any, previousRecords, staffList);
      const collectionPatch =
        r.systemType === 'HOPPER'
          ? collectedAmountPatchAfterHopperReprice(r, r.totalAmount || 0, newStats.totalAmount)
          : {};
      const staffIdPatch =
        !r.staffId &&
        r.date >= '2026-12-28' &&
        resolveStaffForDispatch(staffList, r)?.id
          ? { staffId: resolveStaffForDispatch(staffList, r)!.id }
          : {};

      if (
        legacyStatsChanged(r, newStats) ||
        collectionPatch.collectedAmount !== undefined ||
        collectionPatch.wasUnpaid === true ||
        !!staffIdPatch.staffId
      ) {
        await updateDoc(doc(db, COLLECTION_NAME, r.id!), {
          ...newStats,
          ...collectionPatch,
          ...staffIdPatch,
        });
      }
    }
  } catch (error) {
    console.error("Error syncing daily stats:", error);
  }
};

export const addDispatch = async (data: Omit<DispatchRecord, 'id' | 'uid' | 'createdAt' | 'durationHours' | 'totalAmount' | 'commission' | 'staffPayment' | 'date'> & { date: string }) => {
  try {
    const q = query(
      collection(db, COLLECTION_NAME),
      where('uid', '==', FIXED_UID),
      where('staffName', '==', data.staffName),
      where('date', '==', data.date)
    );
    const snapshot = await getDocs(q);
    const existingRecords = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as DispatchRecord));
    const start = data.startTime instanceof Date
      ? data.startTime
      : (data.startTime.toDate ? data.startTime.toDate() : new Date(data.startTime));
    const end = data.endTime instanceof Date
      ? data.endTime
      : (data.endTime.toDate ? data.endTime.toDate() : new Date(data.endTime));

    if (checkTimeOverlap(existingRecords, data.staffName, start, end)) {
      throw new Error(`${data.staffName} 직원의 같은 시간대 파견기록이 이미 존재합니다.`);
    }

    const staffList = await loadStaffForRates();
    const stats = calculateDispatchStats(data as any, existingRecords, staffList);
    const matchedStaff = resolveStaffForDispatch(staffList, data);

    const record: Omit<DispatchRecord, 'id'> = {
      ...data,
      ...stats,
      ...(matchedStaff?.id ? { staffId: matchedStaff.id } : {}),
      uid: FIXED_UID,
      createdAt: Timestamp.now(),
      wasUnpaid: data.paymentMethod === 'UNPAID',
      isStaffPaid: data.isStaffPaid !== undefined ? data.isStaffPaid : false,
    };

    // Filter out undefined fields recursively
    const cleanRecord = sanitizeForFirestore(record);

    // 같은 저장 요청이 렉/더블클릭으로 동시에 들어와도 동일 문서 ID를 사용하여
    // 두 개의 문서가 생기지 않도록 생성 작업을 멱등 처리한다.
    const dispatchId = dispatchDocId(FIXED_UID, data.date, data.staffName, start, end);
    await setDoc(doc(db, COLLECTION_NAME, dispatchId), cleanRecord);
    try {
      await addEstablishment(data.establishmentName);
    } catch (error) {
      // 기록은 이미 저장됐다. 가게 목록 등록 실패를 저장 실패로 알리면 같은 기록을 다시 넣게 된다.
      console.error('가게 목록 등록 오류:', error);
    }
    await syncStaffDailyStats(data.staffName, data.date);
    return dispatchId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, COLLECTION_NAME);
  }
};

export const updateDispatch = async (id: string, data: Partial<DispatchRecord>) => {
  try {
    let updateData = { ...data };
    
    const needsSync = !!(
      data.startTime || 
      data.endTime || 
      data.systemType || 
      data.isBanti !== undefined || 
      data.isNoBanti !== undefined || 
      data.isRoundUp !== undefined ||
      data.isRoundDownHalf !== undefined ||
      data.isRoundDownFull !== undefined ||
      data.extraFullUnits !== undefined ||
      data.staffName ||
      data.date ||
      data.tip !== undefined
    );

    let previousStaffName: string | undefined;
    let previousDate: string | undefined;

    if (needsSync) {
      const docRef = doc(db, COLLECTION_NAME, id);
      const docSnap = await getDoc(docRef);
      if (!docSnap.exists()) {
        throw new Error('문서를 찾을 수 없습니다.');
      }
      const docData = docSnap.data() as DispatchRecord;
      previousStaffName = docData.staffName;
      previousDate = docData.date;
      
      const staffName = data.staffName || docData.staffName;
      const date = data.date || docData.date;

      const q = query(
        collection(db, COLLECTION_NAME),
        where('uid', '==', FIXED_UID),
        where('staffName', '==', staffName),
        where('date', '==', date)
      );
      const snapshot = await getDocs(q);
      const existingRecords = snapshot.docs
        .filter(doc => doc.id !== id)
        .map(doc => ({ id: doc.id, ...doc.data() } as DispatchRecord));

      const fullData = {
        ...docData,
        ...data
      };
      const start = fullData.startTime instanceof Date
        ? fullData.startTime
        : (fullData.startTime.toDate ? fullData.startTime.toDate() : new Date(fullData.startTime));
      const end = fullData.endTime instanceof Date
        ? fullData.endTime
        : (fullData.endTime.toDate ? fullData.endTime.toDate() : new Date(fullData.endTime));

      if (checkTimeOverlap(existingRecords, staffName, start, end)) {
        throw new Error(`${staffName} 직원의 같은 시간대 파견기록이 이미 존재합니다.`);
      }

      const staffList = await loadStaffForRates();
      const stats = calculateDispatchStats(fullData as any, existingRecords, staffList);
      const collectionPatch =
        fullData.systemType === 'HOPPER'
          ? collectedAmountPatchAfterHopperReprice(
              docData,
              docData.totalAmount || 0,
              stats.totalAmount,
            )
          : {};
      const matchedStaff = resolveStaffForDispatch(staffList, {
        staffId: fullData.staffId,
        staffName,
        date,
        systemType: fullData.systemType,
      });
      updateData = {
        ...updateData,
        ...stats,
        ...collectionPatch,
        ...(matchedStaff?.id ? { staffId: matchedStaff.id } : {}),
      };
    }

    if (data.paymentMethod === 'UNPAID') {
      updateData.wasUnpaid = true;
    }

    // Filter out undefined fields recursively
    const cleanUpdateData = sanitizeForFirestore(updateData);

    await updateDoc(doc(db, COLLECTION_NAME, id), cleanUpdateData);
    if (data.establishmentName) {
      await addEstablishment(data.establishmentName);
    }
    
    if (needsSync) {
      const finalStaffName = data.staffName || previousStaffName;
      const finalDate = data.date || previousDate;
      if (finalStaffName && finalDate) {
        await syncStaffDailyStats(finalStaffName, finalDate);
      }
      // 12월 7일 이후 커피 기록을 다른 직원/날짜로 옮기면 원래 날의 수수료도 다시 맞춘다.
      // 12월 6일 이전 날은 여기서 다시 쓰지 않는다.
      if (
        previousStaffName &&
        previousDate &&
        previousDate >= TABLE_NEW_RULE_START_DATE &&
        (previousStaffName !== finalStaffName || previousDate !== finalDate)
      ) {
        await syncStaffDailyStats(previousStaffName, previousDate);
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${COLLECTION_NAME}/${id}`);
  }
};

export const updateDispatchesAtomically = async (
  updates: Array<{ id: string; updates: Partial<DispatchRecord> }>,
) => {
  if (updates.length === 0) return;
  try {
    const batch = writeBatch(db);
    updates.forEach(({ id, updates: patch }) => {
      batch.update(
        doc(db, COLLECTION_NAME, id),
        sanitizeForFirestore(patch),
      );
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, COLLECTION_NAME);
  }
};

/**
 * 여러 업소 수금을 한 트랜잭션에서 저장한다.
 *
 * 트랜잭션 안에서 최신 문서를 다시 읽고 operationId를 확인하므로 저장 버튼 재클릭,
 * 응답 유실 뒤 재시도, 다른 탭의 동시 저장도 같은 수금 이력을 두 번 추가하지 않는다.
 */
export const applyBulkCollectionsAtomically = async (
  operations: BulkCollectionOperation[],
): Promise<BulkCollectionSaveResult> => {
  if (operations.length === 0) {
    return { appliedOperationIds: [], skippedOperationIds: [] };
  }
  if (operations.length > 50) {
    throw new Error('일괄 수금은 한 번에 50건까지 저장할 수 있습니다.');
  }

  const recordIds = Array.from(
    new Set(operations.flatMap((operation) => operation.recordIds).filter(Boolean)),
  );
  if (recordIds.length > 450) {
    throw new Error('한 번에 변경할 파견 기록이 너무 많습니다. 수금 행을 나누어 저장해 주세요.');
  }

  try {
    return await runTransaction(db, async (transaction) => {
      const refs = new Map(
        recordIds.map((id) => [id, doc(db, COLLECTION_NAME, id)]),
      );
      const snapshots = await Promise.all(
        recordIds.map((id) => transaction.get(refs.get(id)!)),
      );
      const recordsById = new Map<string, DispatchRecord>();
      const rawById = new Map<string, Record<string, unknown>>();
      snapshots.forEach((snapshot, index) => {
        if (snapshot.exists()) {
          rawById.set(recordIds[index], snapshot.data() as Record<string, unknown>);
          recordsById.set(
            recordIds[index],
            normalizeDispatchRecord(snapshot.id, snapshot.data()),
          );
        }
      });

      const createdAt = new Date();
      const plan = planBulkCollectionWrites({
        operations,
        recordsById,
        rawById,
        createdAt,
        nonce: `${createdAt.getTime()}-${Math.random()}`,
        collectedAtFor: (operation) => Timestamp.fromDate(operation.collectedAt),
      });
      commitBulkCollectionPlan(plan, {
        setBackup: (backup) => {
          transaction.set(
            doc(db, BULK_COLLECT_BACKUP_COLLECTION, backup.backupId),
            sanitizeForFirestore({
              backupId: backup.backupId,
              createdAt: Timestamp.fromDate(createdAt),
              createdAtIso: backup.createdAt,
              operationIds: backup.operationIds,
              documents: backup.documents,
            }),
          );
        },
        updateRecord: (id, updates) => {
          const ref = refs.get(id);
          if (!ref) throw new Error('저장할 원본 기록을 찾지 못했습니다.');
          transaction.update(ref, sanitizeForFirestore(updates));
        },
      });

      return {
        appliedOperationIds: plan.appliedOperationIds,
        skippedOperationIds: plan.skippedOperationIds,
        backup: plan.backup,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, COLLECTION_NAME);
  }
};

function bulkCollectBackupFromStored(
  id: string,
  data: Record<string, any>,
): BulkCollectBackup {
  const createdAt = typeof data.createdAtIso === 'string'
    ? data.createdAtIso
    : data.createdAt?.toDate?.() instanceof Date
      ? data.createdAt.toDate().toISOString()
      : new Date().toISOString();
  const restoredRaw = data.restoredAt?.toDate?.() instanceof Date
    ? data.restoredAt.toDate().toISOString()
    : typeof data.restoredAt === 'string'
      ? data.restoredAt
      : undefined;
  return {
    backupId: typeof data.backupId === 'string' ? data.backupId : id,
    createdAt,
    operationIds: Array.isArray(data.operationIds) ? data.operationIds : [],
    documents: Array.isArray(data.documents) ? data.documents : [],
    ...(restoredRaw ? { restoredAt: restoredRaw } : {}),
  };
}

/** 백업에 넣어 둔 원본 문서로 일괄 수금을 되돌린다. 확인은 화면에서 받은 뒤 호출한다. */
export const restoreBulkCollectionBackup = async (
  backupId: string,
): Promise<BulkCollectBackup> => {
  if (!backupId) throw new Error('되돌릴 백업을 찾지 못했습니다.');
  try {
    return await runTransaction(db, async (transaction) => {
      const backupRef = doc(db, BULK_COLLECT_BACKUP_COLLECTION, backupId);
      const snapshot = await transaction.get(backupRef);
      if (!snapshot.exists()) throw new Error('되돌릴 백업을 찾지 못했습니다.');
      const backup = bulkCollectBackupFromStored(snapshot.id, snapshot.data());
      const restoredAt = new Date();
      const outcome = commitBulkCollectRestore(
        backup,
        {
          setRecord: (id, data) => {
            transaction.set(
              doc(db, COLLECTION_NAME, id),
              sanitizeForFirestore(data),
            );
          },
          markRestored: (restoredAtIso) => {
            transaction.update(backupRef, {
              restoredAt: Timestamp.fromDate(new Date(restoredAtIso)),
            });
          },
        },
        restoredAt,
      );
      if (outcome.error || !outcome.restored) {
        throw new Error(outcome.error || '일괄 수금을 되돌리지 못했습니다.');
      }
      return outcome.restored;
    });
  } catch (error) {
    if (error instanceof Error && !('code' in error)) throw error;
    handleFirestoreError(error, OperationType.UPDATE, BULK_COLLECT_BACKUP_COLLECTION);
  }
};

/**
 * 소속 일괄지급 전용 처리.
 * 실행 시점의 서버 데이터를 트랜잭션으로 다시 읽고 미지급 기록만 갱신한다.
 * 이미 지급된 기록의 지급수단과 지급시각은 절대 덮어쓰지 않는다.
 */
export const payUnpaidDispatches = async (
  ids: string[],
  method: 'CASH' | 'TRANSFER',
  paidAt: Timestamp,
): Promise<number> => {
  const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
  if (uniqueIds.length === 0) return 0;

  try {
    return await runTransaction(db, async (transaction) => {
      const refs = uniqueIds.map((id) => doc(db, COLLECTION_NAME, id));
      const snapshots = await Promise.all(
        refs.map((docRef) => transaction.get(docRef)),
      );

      let updatedCount = 0;
      snapshots.forEach((snapshot, index) => {
        if (!snapshot.exists()) return;
        const current = snapshot.data() as DispatchRecord;
        if (current.isStaffPaid === true) return;

        transaction.update(refs[index], {
          isStaffPaid: true,
          staffPaymentMethod: method,
          staffPaidAt: paidAt,
        });
        updatedCount += 1;
      });

      return updatedCount;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, COLLECTION_NAME);
  }
};

/**
 * Firestore 문서 → 화면용 기록으로 읽을 때의 정규화.
 *
 * `collectedAmount` 는 "부분 수금/감액이 있을 때만" 의미가 있는 값이다.
 * 수금 완료(현금/계좌) 상태인데 저장된 수금 이력이 없고 collectedAmount 가 0 이면,
 * 이는 실제로 0원을 받은 것이 아니라 예전 '전체 취소'(미수 전환 시 0 기록)가 남긴 값이
 * 이후 파견 수정 폼에서 현장 수금으로 바꿀 때 그대로 따라온 흔적이다.
 * (0원 수금은 항상 수금 이력과 함께 저장되므로, 이력 없는 0 은 '미기록'과 같다.)
 * 이런 값은 제거해서 다른 현장 수금 기록과 동일하게 "청구액 전액 수금"으로 읽히게 한다.
 * 저장된 데이터는 건드리지 않는다 (읽기 해석만 통일).
 */
export const normalizeDispatchRecord = (id: string, data: Record<string, any>): DispatchRecord => {
  const record = { id, ...data } as DispatchRecord;
  const isPaid = record.paymentMethod === 'CASH' || record.paymentMethod === 'TRANSFER';
  const hasStoredHistory = Array.isArray(record.collectionHistory) && record.collectionHistory.length > 0;
  if (isPaid && !hasStoredHistory && record.collectedAmount === 0) {
    delete (record as any).collectedAmount;
  }
  return record;
};

export const subscribeToDispatches = (
  date: string,
  callback: (records: DispatchRecord[]) => void,
  onError?: (error: Error) => void,
  /** 서버와 맞춘 자료인지, 이 기기에 남아 있던 자료인지 */
  onSync?: (synced: boolean) => void,
) => {
  const q = query(
    collection(db, COLLECTION_NAME),
    where('uid', '==', FIXED_UID),
    where('date', '==', date),
    orderBy('startTime', 'desc')
  );

  let delivered = false;
  return onSnapshot(q, { includeMetadataChanges: true }, (snapshot) => {
    onSync?.(!snapshot.metadata.fromCache);
    if (delivered && snapshot.docChanges().length === 0) return;
    delivered = true;
    deferWhileCollectTyping("records", () => {
      const records = snapshot.docs.map(doc => normalizeDispatchRecord(doc.id, doc.data()));
      callback(records);
    });
  }, (error) => {
    if (onError) onError(error);
    const errInfo = getErrorInfo(error, OperationType.LIST, COLLECTION_NAME);
    console.error('Firestore Subscription Error: ', JSON.stringify(errInfo));
  });
};

export const subscribeToAllUnpaidDispatches = (callback: (records: DispatchRecord[]) => void, onError?: (error: Error) => void) => {
  const q = query(
    collection(db, COLLECTION_NAME),
    where('uid', '==', FIXED_UID),
    where('wasUnpaid', '==', true),
    orderBy('date', 'desc')
  );

  return onSnapshot(q, (snapshot) => {
    deferWhileCollectTyping("all-unpaid", () => {
      const records = snapshot.docs.map(doc => normalizeDispatchRecord(doc.id, doc.data()));
      callback(records);
    });
  }, (error) => {
    if (onError) onError(error);
    const errInfo = getErrorInfo(error, OperationType.LIST, COLLECTION_NAME);
    console.error('Firestore Subscription Error: ', JSON.stringify(errInfo));
  });
};

export const subscribeToUnpaidStaffDispatches = (callback: (records: DispatchRecord[]) => void, onError?: (error: Error) => void) => {
  const q = query(
    collection(db, COLLECTION_NAME),
    where('uid', '==', FIXED_UID),
    where('isStaffPaid', '==', false),
    orderBy('date', 'desc')
  );

  return onSnapshot(q, (snapshot) => {
    deferWhileCollectTyping("unpaid-staff", () => {
      const records = snapshot.docs.map(doc => normalizeDispatchRecord(doc.id, doc.data()));
      callback(records);
    });
  }, (error) => {
    if (onError) onError(error);
    const errInfo = getErrorInfo(error, OperationType.LIST, COLLECTION_NAME);
    console.error('Firestore Subscription Error: ', JSON.stringify(errInfo));
  });
};

export const fetchPaidStaffDispatches = async (): Promise<DispatchRecord[]> => {
  const q = query(
    collection(db, COLLECTION_NAME),
    where('uid', '==', FIXED_UID),
    where('isStaffPaid', '==', true),
    orderBy('date', 'desc')
  );
  const snapshot = await getDocs(q);
  return snapshot.docs.map(doc =>
    normalizeDispatchRecord(doc.id, doc.data())
  );
};

/** 지운 기록의 원본을 돌려준다. 되돌리기에서 그대로 다시 만들 때 쓴다. */
export const deleteDispatch = async (id: string): Promise<Record<string, any> | undefined> => {
  try {
    const docSnap = await getDoc(doc(db, COLLECTION_NAME, id));
    const docData = docSnap.data();
    await deleteDoc(doc(db, COLLECTION_NAME, id));
    if (docData) {
      await syncStaffDailyStats(docData.staffName, docData.date);
    }
    return docData;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${COLLECTION_NAME}/${id}`);
  }
};

/**
 * 방금 한 진행, 종료, 튕김, 퇴근을 되돌린다.
 * 트랜잭션에서 서버의 현재 값을 다시 읽고, 이 기기가 저장한 그대로일 때만 바꾼다.
 * 그사이 다른 기기에서 바뀐 사람은 건드리지 않고 이유와 함께 돌려준다.
 */
export const undoStaffAction = async (plan: UndoPlan): Promise<UndoResult> => {
  const result: UndoResult = { undone: [], blocked: [] };
  // 출근부 문서를 함께 고치는 동작이 있어 한 사람씩 처리한다.
  for (const item of plan.items) {
    try {
      const reason = await undoOne(plan.date, item);
      if (reason) result.blocked.push({ name: item.name, reason });
      else result.undone.push(item.name);
    } catch (error) {
      console.error('되돌리기 오류:', error);
      result.blocked.push({ name: item.name, reason: '연결 문제로 확인하지 못했습니다', retry: true });
    }
  }
  return result;
};

async function undoOne(date: string, item: UndoItem): Promise<string | null> {
  const attendanceRef = doc(db, ATTENDANCE_COLLECTION, `${FIXED_UID}_${date}`);
  if (item.kind === 'off') {
    return runTransaction(db, async (transaction) => {
      const attendance = (await transaction.get(attendanceRef)).data();
      const reason = undoBlockedReason(item, { attendance, others: [] });
      if (reason) return reason;
      transaction.update(
        attendanceRef,
        'offStaffIds', arrayRemove(item.staffId),
        new FieldPath('offTimes', item.staffId), deleteField(),
      );
      return null;
    });
  }

  const recordId = item.kind === 'bounce' ? item.removed?.id : item.recordId;
  const recordRef = recordId ? doc(db, COLLECTION_NAME, recordId) : null;
  // 이름을 바꾼 직원은 기록에 예전 이름이 남아 있을 수 있어 저장된 이름으로 찾는다.
  const stored = item.kind === 'bounce'
    ? item.removed?.data
    : recordRef && (await getDocFromServer(recordRef)).data();
  const staffName: string = stored?.staffName || item.name;
  // 트랜잭션은 조건 검색을 할 수 없어 같은 사람의 다른 기록은 바로 전에 서버에서 읽는다.
  const others = (await getDocsFromServer(query(
    collection(db, COLLECTION_NAME),
    where('uid', '==', FIXED_UID),
    where('staffName', '==', staffName),
    where('date', '==', date),
  ))).docs
    .filter((snapshot) => snapshot.id !== recordId)
    .map((snapshot) => ({ id: snapshot.id, ...snapshot.data() } as DispatchRecord));
  const bounceRef = item.kind === 'bounce' ? doc(db, BOUNCED_COLLECTION, item.bounceId) : null;

  const reason = await runTransaction(db, async (transaction) => {
    const attendance = (await transaction.get(attendanceRef)).data();
    const record = recordRef ? (await transaction.get(recordRef)).data() : undefined;
    const bounce = bounceRef ? (await transaction.get(bounceRef)).data() : undefined;
    const blocked = undoBlockedReason(item, { attendance, record, bounce, others });
    if (blocked) return blocked;

    if (item.kind === 'finish') {
      const reopened = { ...record, endTime: record!.startTime } as any;
      transaction.update(recordRef!, calculateDispatchStats(reopened, others, cachedStaffForRates));
      return null;
    }
    if (item.kind === 'progress') transaction.delete(recordRef!);
    if (item.kind === 'bounce') {
      transaction.delete(bounceRef!);
      if (item.removed) transaction.set(recordRef!, item.removed.data);
    }
    if (item.choice) {
      transaction.update(
        attendanceRef,
        new FieldPath('activeChoices', item.choice.key),
        sanitizeForFirestore(item.choice.value),
      );
    }
    return null;
  });
  if (!reason && recordId) await syncStaffDailyStats(staffName, date);
  return reason;
}

export const addBouncedRecord = async (data: Omit<BouncedRecord, 'id' | 'createdAt' | 'uid'>) => {
  try {
    const payload = sanitizeForFirestore({
      ...data,
      uid: FIXED_UID,
      createdAt: Timestamp.now(),
    });
    const docRef = await addDoc(collection(db, BOUNCED_COLLECTION), payload);
    return docRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, BOUNCED_COLLECTION);
  }
};

export const deleteBouncedRecord = async (id: string) => {
  try {
    await deleteDoc(doc(db, BOUNCED_COLLECTION, id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${BOUNCED_COLLECTION}/${id}`);
  }
};

export const subscribeToBouncedRecords = (
  date: string,
  callback: (records: BouncedRecord[]) => void,
  onError?: (error: unknown) => void
) => {
  const q = query(
    collection(db, BOUNCED_COLLECTION),
    where('uid', '==', FIXED_UID),
    where('date', '==', date)
  );

  return onSnapshot(q, (snapshot) => {
    deferWhileCollectTyping("bounced", () => {
      const records = snapshot.docs.map((doc) => ({
        id: doc.id,
        ...doc.data()
      } as BouncedRecord));
      callback(records);
    });
  }, (error) => {
    if (onError) onError(error);
    const errInfo = getErrorInfo(error, OperationType.LIST, BOUNCED_COLLECTION);
    console.error('Firestore Subscription Error: ', JSON.stringify(errInfo));
  });
};

export const subscribeToDispatchesByDateRange = (
  startDate: string,
  endDate: string,
  callback: (
    records: DispatchRecord[],
    metadata: { fromCache: boolean; hasPendingWrites: boolean },
  ) => void,
  onError?: (error: unknown) => void
) => {
  const q = query(
    collection(db, COLLECTION_NAME),
    where('uid', '==', FIXED_UID),
    where('date', '>=', startDate),
    where('date', '<=', endDate)
  );

  return onSnapshot(
    q,
    { includeMetadataChanges: true },
    (snapshot) => {
      deferWhileCollectTyping("records-range", () => {
        const records = snapshot.docs.map((doc) =>
          normalizeDispatchRecord(doc.id, doc.data() as Record<string, any>)
        );
        callback(records, {
          fromCache: snapshot.metadata.fromCache,
          hasPendingWrites: snapshot.metadata.hasPendingWrites,
        });
      });
    },
    (error) => {
      if (onError) onError(error);
      const errInfo = getErrorInfo(error, OperationType.LIST, COLLECTION_NAME);
      console.error('Firestore Dispatches Range Error: ', JSON.stringify(errInfo));
    }
  );
};

export const subscribeToBouncedByDateRange = (
  startDate: string,
  endDate: string,
  callback: (records: BouncedRecord[]) => void,
  onError?: (error: unknown) => void
) => {
  const q = query(
    collection(db, BOUNCED_COLLECTION),
    where('uid', '==', FIXED_UID),
    where('date', '>=', startDate),
    where('date', '<=', endDate)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      deferWhileCollectTyping("bounced-range", () => {
        const records = snapshot.docs.map((doc) => ({
          id: doc.id,
          ...doc.data(),
        } as BouncedRecord));
        callback(records);
      });
    },
    (error) => {
      if (onError) onError(error);
      const errInfo = getErrorInfo(error, OperationType.LIST, BOUNCED_COLLECTION);
      console.error('Firestore Bounced Range Error: ', JSON.stringify(errInfo));
    }
  );
};

export const subscribeToAttendanceByDateRange = (
  startDate: string,
  endDate: string,
  callback: (attendanceList: Array<{ date: string; staffIds: string[]; checkInTimes?: Record<string, any> }>) => void,
  onError?: (error: Error) => void
) => {
  return subscribeToWeeklyAttendance(startDate, endDate, callback, onError);
};
