import { ChevronDown } from "lucide-react";
import { cn } from "../lib/utils";

const inManwon = (amount: number) => (amount / 10000).toFixed(1);

/** 휴대폰 첫 화면의 금액 한 줄. 누르면 원래 금액 카드 네 장이 펼쳐진다. */
export function MobileMoneyBar({
  collected,
  unpaid,
  commission,
  staffPaid,
  open,
  onToggle,
}: {
  collected: number;
  unpaid: number;
  commission: number;
  staffPaid: number;
  open: boolean;
  onToggle: () => void;
}) {
  const cells = [
    { label: "수금", amount: collected, tone: "text-emerald-600" },
    { label: "총 미수", amount: unpaid, tone: "text-red-600" },
    { label: "수수료", amount: commission, tone: "text-blue-600" },
    { label: "지급", amount: staffPaid, tone: "text-purple-600" },
  ];
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      aria-label={open ? "금액 접기" : "금액 자세히 보기"}
      className="sm:hidden mb-3 flex min-h-12 w-full items-center gap-1 rounded-2xl border border-stone-200 bg-white px-2 py-1.5 shadow-sm active:bg-stone-50"
    >
      <span className="grid min-w-0 flex-1 grid-cols-4">
        {cells.map((cell) => (
          <span key={cell.label} className="flex min-w-0 flex-col items-center leading-tight">
            <span className="text-[11px] font-bold text-stone-500">{cell.label}</span>
            <span className={cn("text-[15px] font-black tracking-tighter tabular-nums", cell.tone)}>
              {inManwon(cell.amount)}
              <span className="text-[10px] font-bold text-stone-400">만</span>
            </span>
          </span>
        ))}
      </span>
      <ChevronDown
        className={cn("h-5 w-5 shrink-0 text-stone-500 transition-transform", open && "rotate-180")}
      />
    </button>
  );
}
