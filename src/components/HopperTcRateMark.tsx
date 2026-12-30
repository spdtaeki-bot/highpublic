import { showsHopperHighRateMark } from "../lib/hopperTcTier";
import type { Staff } from "../types";

export function HopperTcRateMark({
  staff,
}: {
  staff?: Pick<Staff, "type" | "hopperTcRateHistory"> | null;
}) {
  if (!showsHopperHighRateMark(staff)) return null;
  return (
    <span
      className="px-1 py-0.5 rounded text-[7px] font-black leading-none bg-fuchsia-700 text-white shrink-0"
      title="하퍼 TC 12만"
      aria-label="하퍼 TC 12만"
    >
      12
    </span>
  );
}

export function findStaffByName(
  staffList: Staff[] | undefined,
  name: string,
): Staff | undefined {
  if (!staffList || !name) return undefined;
  const trimmed = name.trim();
  const matches = staffList.filter(
    (staff) =>
      staff.name.trim() === trimmed ||
      (staff.previousNames || []).some((previous) => previous.trim() === trimmed),
  );
  if (matches.length === 1) return matches[0];
  const hoppers = matches.filter((staff) => staff.type === "HOPPER");
  return hoppers.length === 1 ? hoppers[0] : undefined;
}
