import type { DispatchRecord } from "../types";
import { getRecordCollectionHistory } from "./utils";

export interface IncomingCollect {
  /** 이번에 수금하는 업소. 비어 있으면 업소는 비교하지 않는다. */
  establishmentName: string;
  collectedAt: Date;
  depositorName?: string;
  amount: number;
}

/**
 * 같은 돈을 두 번 입력했을 가능성이 있는 기존 수금을 찾는다.
 * 같은 분에 들어온 수금 중 같은 업소이거나, 업소가 달라도 입금자와 금액이 모두 같은 것만 해당한다.
 * 입금자 없이 금액만 같은 다른 업소의 수금은 흔한 일이라 묻지 않는다.
 */
export function findDuplicateCollect(
  records: DispatchRecord[],
  incoming: IncomingCollect,
): DispatchRecord | undefined {
  const minute = toMinute(incoming.collectedAt);
  if (minute === null) return undefined;
  const shop = nameKey(incoming.establishmentName);
  const sameMinute = records.filter(
    (record) => record.paymentMethod !== "UNPAID" && toMinute(record.collectedAt) === minute,
  );
  const sameShop = shop
    ? sameMinute.find((record) => nameKey(record.establishmentName) === shop)
    : undefined;
  return sameShop || sameMinute.find((record) => hasSameDeposit(record, minute, incoming));
}

function hasSameDeposit(
  record: DispatchRecord,
  minute: number,
  incoming: IncomingCollect,
): boolean {
  const depositor = nameKey(incoming.depositorName);
  if (!depositor) return false;
  return getRecordCollectionHistory(record).some(
    (entry) =>
      toMinute(entry.collectedAt) === minute &&
      (entry.amount || 0) === incoming.amount &&
      nameKey(entry.depositorName || record.depositorName) === depositor,
  );
}

function nameKey(value: string | null | undefined): string {
  return (value || "").replace(/\s+/g, "").toLowerCase();
}

function toMinute(value: any): number | null {
  if (!value) return null;
  const time = (value.toDate ? value.toDate() : new Date(value)).getTime();
  return Number.isNaN(time) ? null : Math.floor(time / 60_000);
}
