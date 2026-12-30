export type SystemType = 'TABLE' | 'PUBLIC' | 'HOPPER';
export type StaffType = 'HOPPER' | 'PUBLIC' | 'COFFEE';
export type PaymentMethod = 'CASH' | 'TRANSFER' | 'UNPAID';

export interface CollectionHistoryEntry {
  collectedAt: any; // Firestore Timestamp
  amount?: number;
  paymentMethod?: PaymentMethod;
  depositorName?: string;
  /** 일괄 수금 재시도/다중 탭 중복 저장을 식별하는 결정적 키 */
  operationId?: string;
  note?: string; // e.g. "1차 수금", "2차 추가수금", "3차 추가수금"
  /**
   * true  = 이 기록(직원) 개인의 현장 수금. 업소 단위 일괄/추가수금에 의해 절대 변경되지 않는다.
   * false = 업소 단위 공용 수금(일괄/추가수금).
   * undefined = 과거 데이터. note/isDispatchBoxCollection 으로 추정한다.
   */
  isOnSite?: boolean;
  /**
   * true  = 업소 단위 공용 수금 원장 항목 (일괄 수금 / N차 추가수금). 같은 업소 기록들에 동일하게 복제 저장되며 합산 시 한 번만 센다.
   * false = 이 기록(직원) 개인의 수금 (현장 수금 또는 개별 수금). 기록마다 각각 합산한다.
   * undefined = 과거 데이터. 기록 간 이력 동일성 + 금액 대조로 추정한다.
   */
  isShared?: boolean;
}

export interface BouncedRecord {
  id?: string;
  staffName: string;
  establishmentName: string;
  time: string; // e.g. "19:30"
  date: string; // YYYY-MM-DD
  createdAt: any;
  uid: string;
}

export interface DispatchRecord {
  id?: string;
  staffName: string;
  establishmentName: string;
  systemType: SystemType;
  startTime: any; // Firestore Timestamp
  endTime: any; // Firestore Timestamp
  durationHours: number;
  totalAmount: number;
  commission: number;
  staffPayment: number;
  paymentMethod: PaymentMethod;
  date: string; // YYYY-MM-DD
  isBanti?: boolean;
  isNoBanti?: boolean;
  isStaffPaid?: boolean;
  staffPaymentMethod?: 'CASH' | 'TRANSFER';
  wasUnpaid?: boolean;
  collectedAt?: any; // Firestore Timestamp
  additionalCollectedAt?: any; // Firestore Timestamp
  collectionHistory?: CollectionHistoryEntry[];
  staffPaidAt?: any; // Firestore Timestamp
  isPass?: boolean;
  isRoundUp?: boolean;
  isRoundDownHalf?: boolean;
  isRoundDownFull?: boolean;
  extraFullUnits?: number;
  /** 직원 문서 ID. 같은 이름이 있어도 하퍼 TC 단가를 이 값으로 가른다. */
  staffId?: string;
  isDispatchBoxCollection?: boolean;
  tip?: number;
  depositorName?: string;
  collectedAmount?: number;
  isBounced?: boolean;
  bounceCount?: number;
  unpaidMemo?: string;
  unpaidMemoUpdatedAt?: any; // Firestore Timestamp
  createdAt: any; // Firestore Timestamp
  uid: string;
}

export interface Staff {
  id?: string;
  name: string;
  active: boolean;
  uid: string;
  createdAt: any;
  type: StaffType;
  employmentType?: "DIRECT" | "DELEGATED";
  isBanti?: boolean;
  isNoBanti?: boolean;
  defaultTip?: number;
  accountNumber?: string;
  previousNames?: string[];
  /**
   * 현재(가장 늦은 적용일) 하퍼 TC 청구 단가.
   * 없거나 110000이면 기본 단가. 120000만 12만 단가다.
   */
  hopperTcRate?: 110000 | 120000;
  /** hopperTcRate 가 적용되기 시작한 영업일 YYYY-MM-DD. */
  hopperTcRateEffectiveDate?: string;
  /**
   * 하퍼 TC 단가 변경 이력. 각 항목은 그 영업일부터 다음 변경 전까지 적용된다.
   * 직원 문서 ID에 붙어 있으며 표시 이름만으로 저장하지 않는다.
   */
  hopperTcRateHistory?: Array<{
    rate: 110000 | 120000;
    effectiveDate: string;
  }>;
}

export interface ActiveChoice {
  establishmentName: string;
  choiceTime: string; // e.g. "19:30"
  createdAt?: any;
}

export interface Attendance {
  id?: string;
  date: string;
  staffIds: string[];
  checkInTimes?: Record<string, any>; // staffId -> Firestore Timestamp
  offStaffIds?: string[]; // IDs of staff who have left for the day
  manualDailyProfits?: Record<string, number>; // staffId -> manual profit amount
  activeChoices?: Record<string, ActiveChoice>; // staffName -> ActiveChoice
  uid: string;
}

// TABLE 50000은 2026-12-06까지의 커피 시간당 단가다.
// 2026-12-07부터는 src/lib/dispatchPricing.ts 의 TABLE_NEW_RULE_START_DATE 규칙을 쓴다.
// HOPPER 100000은 2026-12-20까지의 하퍼 시간당 청구 단가다.
// 2026-12-21부터는 src/lib/dispatchPricing.ts 의 HOPPER_NEW_RULE_START_DATE 규칙을 쓴다.
// PUBLIC 80000은 2026-12-20까지의 퍼블릭 시간당 청구 단가다.
// 2026-12-21부터는 src/lib/dispatchPricing.ts 의 PUBLIC_NEW_RULE_START_DATE 규칙을 쓴다.
export const SYSTEM_RATES: Record<SystemType, number> = {
  TABLE: 50000,
  PUBLIC: 80000,
  HOPPER: 100000,
};

export const COMMISSION_RATE = 10000;
