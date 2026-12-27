import React, { useMemo } from "react";
import { pickEstablishments } from "../lib/recentEstablishments";
import { cn } from "../lib/utils";

const MAX_VISIBLE = 30;

const TONES = {
  purple: "bg-purple-600 text-white border-purple-600",
  rose: "bg-rose-600 text-white border-rose-600",
  stone: "bg-stone-900 text-white border-stone-900",
};

/** 가게를 한 번에 누를 수 있는 큰 버튼 목록. 오늘 쓴 가게가 최근 순으로 먼저 나온다. */
export function EstablishmentPicker({
  names,
  recent,
  query,
  selected,
  tone,
  onSelect,
  className,
}: {
  names: string[];
  recent: string[];
  query: string;
  selected: string;
  tone: keyof typeof TONES;
  onSelect: (name: string) => void;
  className?: string;
}) {
  const picked = useMemo(
    () => pickEstablishments(names, recent, query),
    [names, recent, query],
  );
  const others = picked.others.slice(0, Math.max(0, MAX_VISIBLE - picked.recent.length));
  if (picked.recent.length === 0 && others.length === 0) return null;

  const renderButton = (name: string) => (
    <button
      key={name}
      type="button"
      onClick={() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        onSelect(name);
      }}
      className={cn(
        "min-h-12 px-1.5 py-1 rounded-xl border text-sm font-black leading-tight break-keep transition-all active:scale-95 cursor-pointer",
        selected.trim() === name
          ? TONES[tone]
          : "bg-white text-stone-800 border-stone-300 hover:bg-stone-100",
      )}
    >
      {name}
    </button>
  );

  return (
    <div className={cn("max-h-52 overflow-y-auto overscroll-contain space-y-2", className)}>
      {picked.recent.length > 0 && (
        <div className="space-y-1">
          <p className="ml-0.5 text-[11px] font-black text-stone-500">오늘 간 가게 (최근 순)</p>
          <div className="grid grid-cols-3 gap-1.5">{picked.recent.map(renderButton)}</div>
        </div>
      )}
      {others.length > 0 && (
        <div className="space-y-1">
          {picked.recent.length > 0 && (
            <p className="ml-0.5 text-[11px] font-black text-stone-500">다른 가게</p>
          )}
          <div className="grid grid-cols-3 gap-1.5">{others.map(renderButton)}</div>
        </div>
      )}
    </div>
  );
}
