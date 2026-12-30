export function HopperTcMarker({
  show,
  className = "",
}: {
  show: boolean;
  className?: string;
}) {
  if (!show) return null;
  return (
    <span
      className={`inline-flex items-center justify-center px-0.5 rounded text-[8px] sm:text-[9px] font-black leading-none text-fuchsia-800 bg-fuchsia-100 border border-fuchsia-200 ${className}`}
      title="하퍼 TC 12만"
      aria-label="하퍼 TC 12만"
    >
      12
    </span>
  );
}
