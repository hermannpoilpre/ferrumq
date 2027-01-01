import type { SourceResponse } from "../../api/types";
import { SourceViewer, type SourceHighlightTone } from "../SourceViewer";

export type SourceLoadState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "success"; source: SourceResponse };

export function ScanSourcePanel({
  sourceState,
  highlights,
  highlightTone,
  highlightLabel,
  onRetry,
}: {
  sourceState: SourceLoadState;
  highlights: number[];
  highlightTone: SourceHighlightTone;
  highlightLabel: string;
  onRetry: () => void;
}) {
  return (
    <section
      aria-label="Code source"
      className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 shadow-xl shadow-black/10 sm:p-5"
    >
      <h2 className="text-lg font-semibold tracking-tight text-white">
        Code source
      </h2>

      <div className="mt-4">
        {sourceState.status === "success" ? (
          <SourceViewer
            source={sourceState.source}
            highlights={highlights}
            highlightTone={highlightTone}
            highlightLabel={highlightLabel}
          />
        ) : sourceState.status === "error" ? (
          <div
            role="alert"
            className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-4"
          >
            <p className="text-sm text-rose-100">{sourceState.message}</p>
            <button
              type="button"
              onClick={onRetry}
              className="mt-3 inline-flex items-center justify-center rounded-md border border-rose-400/50 px-3 py-1.5 text-xs font-medium text-rose-100 transition-colors hover:bg-rose-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
            >
              Réessayer
            </button>
          </div>
        ) : (
          <div
            role="status"
            aria-label="Chargement du code source"
            className="flex items-center gap-3 rounded-lg border border-slate-800 bg-slate-950/60 p-5 text-sm text-slate-300"
          >
            <span
              aria-hidden="true"
              className="h-4 w-4 animate-spin rounded-full border-2 border-slate-600 border-t-amber-300"
            />
            <span>Chargement du code source…</span>
          </div>
        )}
      </div>
    </section>
  );
}
