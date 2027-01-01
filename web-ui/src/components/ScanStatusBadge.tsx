function StatusIcon({ status }: { status: string | null }) {
  if (status === "PASS") {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        fill="none"
        className="h-3 w-3 shrink-0"
      >
        <circle
          cx="8"
          cy="8"
          r="6"
          stroke="currentColor"
          strokeWidth="1.5"
        />
        <path
          d="m5.2 8.2 1.8 1.8 3.8-4"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (status === "FAIL") {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        fill="none"
        className="h-3 w-3 shrink-0"
      >
        <circle
          cx="8"
          cy="8"
          r="6"
          stroke="currentColor"
          strokeWidth="1.5"
        />
        <path
          d="m5.8 5.8 4.4 4.4m0-4.4-4.4 4.4"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      fill="none"
      className="h-3 w-3 shrink-0"
    >
      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

export function ScanStatusBadge({
  status,
  className = "",
}: {
  status: string | null;
  className?: string;
}) {
  const normalized = status?.trim().toUpperCase() ?? null;
  const label = normalized || "Aucun scan";
  const tone =
    normalized === "PASS"
      ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
      : normalized === "FAIL"
        ? "border-rose-500/40 bg-rose-500/15 text-rose-200"
        : "border-slate-600 bg-slate-800 text-slate-300";

  return (
    <span
      className={
        "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-semibold " +
        tone +
        (className ? " " + className : "")
      }
    >
      <StatusIcon status={normalized} />
      {label}
    </span>
  );
}
