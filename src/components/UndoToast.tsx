import { useEffect } from "react";
import { Undo2 } from "lucide-react";
import { cn } from "../lib/utils";

export const UNDO_TOAST_MS = 8000;

export interface UndoToastState {
  id: number;
  text: string;
  /** busy: 되돌리는 중, done: 결과만 보여 준다 */
  phase: "offer" | "busy" | "done";
}

export function UndoToast({
  toast,
  raised,
  onUndo,
  onClose,
}: {
  toast: UndoToastState | null;
  /** 여러 명 선택 막대가 떠 있으면 그 위로 올린다 */
  raised: boolean;
  onUndo: () => void;
  onClose: () => void;
}) {
  const id = toast?.id;
  const phase = toast?.phase;
  useEffect(() => {
    if (!phase || phase === "busy") return;
    const timer = setTimeout(onClose, phase === "done" ? 3000 : UNDO_TOAST_MS);
    return () => clearTimeout(timer);
  }, [id, phase]);

  if (!toast) return null;
  return (
    <div
      role="status"
      className={cn(
        "fixed left-3 right-[6.75rem] z-[85] flex min-h-14 items-center gap-2 rounded-2xl bg-stone-950/95 py-1.5 pl-4 pr-1.5 text-white shadow-2xl ring-1 ring-white/20 sm:left-1/2 sm:right-auto sm:w-[26rem] sm:-translate-x-1/2",
        raised
          ? "bottom-[calc(8.75rem+env(safe-area-inset-bottom))] sm:bottom-40"
          : "bottom-[calc(5rem+env(safe-area-inset-bottom))] sm:bottom-24",
      )}
    >
      <span className="min-w-0 flex-1 break-keep text-base font-black leading-tight">
        {toast.text}
      </span>
      {toast.phase !== "done" && (
        <button
          type="button"
          onClick={onUndo}
          disabled={toast.phase === "busy"}
          className="flex h-12 shrink-0 cursor-pointer items-center gap-1 rounded-xl bg-amber-400 px-3 text-base font-black text-stone-950 active:scale-95 disabled:opacity-60"
        >
          <Undo2 className="h-5 w-5" />
          {toast.phase === "busy" ? "확인 중" : "되돌리기"}
        </button>
      )}
    </div>
  );
}
