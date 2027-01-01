import type { BlameRange, SourceResponse } from "../api/types";
import { formatDateTime, shortCommit } from "../lib/format";

export type SourceHighlightTone = "rose" | "amber" | "sky";

const highlightRow: Record<SourceHighlightTone, string> = {
  rose: "bg-rose-500/10",
  amber: "bg-amber-500/10",
  sky: "bg-sky-500/10",
};

const highlightNumber: Record<SourceHighlightTone, string> = {
  rose: "text-rose-300",
  amber: "text-amber-300",
  sky: "text-sky-300",
};

function sourceLines(content: string): string[] {
  const normalized = content.split("\r\n").join("\n").split("\r").join("\n");
  if (normalized === "") {
    return [];
  }
  const lines = normalized.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "" && normalized.endsWith("\n")) {
    lines.pop();
  }
  return lines;
}

function blameForLine(
  blame: BlameRange[],
  lineNumber: number,
): BlameRange | undefined {
  return blame.find(
    (range) =>
      lineNumber >= range.startingLine && lineNumber <= range.endingLine,
  );
}

export function SourceViewer({
  source,
  highlights = [],
  highlightTone = "rose",
  highlightLabel = "Ligne non couverte",
  compact = false,
}: {
  source: SourceResponse;
  highlights?: number[];
  highlightTone?: SourceHighlightTone;
  highlightLabel?: string;
  compact?: boolean;
}) {
  const lines = sourceLines(source.content);
  const highlighted = new Set(highlights);
  const hasHighlights = highlights.length > 0;

  return (
    <div className={compact ? "space-y-2" : "mt-4 space-y-4"}>
      {!compact ? (
        <>
          <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/60 p-4">
            <div className="min-w-0">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-400">
                Fichier source
              </p>
              <code className="mt-1 block break-all font-mono text-sm text-slate-100">
                {source.filePath}
              </code>
            </div>
            <dl className="grid gap-x-5 gap-y-2 text-xs text-slate-400 sm:grid-cols-2">
              <div>
                <dt className="inline text-slate-500">Commit </dt>
                <dd className="inline">
                  <code
                    title={source.commitSha}
                    className="font-mono text-slate-200"
                  >
                    {shortCommit(source.commitSha)}
                  </code>
                </dd>
              </div>
              <div>
                <dt className="inline text-slate-500">Fournisseur </dt>
                <dd className="inline text-slate-200">{source.provider}</dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="inline text-slate-500">Dépôt </dt>
                <dd className="inline break-all font-mono text-slate-200">
                  {source.projectPath}
                </dd>
              </div>
            </dl>
          </div>

          {source.blameAvailable ? (
            <p className="text-xs text-slate-400">
              Les annotations git-blame sont affichées au début de chaque plage
              de lignes.
            </p>
          ) : (
            <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
              Les annotations git-blame ne sont pas disponibles pour ce fichier.
            </p>
          )}

          {hasHighlights ? (
            <p className="text-xs text-rose-200">
              Les lignes surlignées sont signalées dans le code source.
            </p>
          ) : null}
        </>
      ) : null}

      {lines.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-700 bg-slate-950/40 p-5 text-sm text-slate-300">
          Ce fichier est vide.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-950/80">
          <ol aria-label="Code source" className="min-w-max divide-y divide-slate-900">
            {lines.map((line, index) => {
              const lineNumber = index + 1;
              const isHighlighted = highlighted.has(lineNumber);
              const blame = source.blameAvailable
                ? blameForLine(source.blame, lineNumber)
                : undefined;
              const showBlame = blame?.startingLine === lineNumber;
              return (
                <li
                  key={lineNumber}
                  className={
                    "grid grid-cols-[3.5rem_minmax(0,1fr)] px-3 py-1 font-mono text-xs " +
                    (isHighlighted ? highlightRow[highlightTone] : "")
                  }
                >
                  <span
                    title={isHighlighted ? highlightLabel : undefined}
                    className={
                      "select-none pr-3 text-right " +
                      (isHighlighted
                        ? highlightNumber[highlightTone]
                        : "text-slate-500")
                    }
                  >
                    {lineNumber}
                    {isHighlighted ? (
                      <span className="sr-only"> {highlightLabel}</span>
                    ) : null}
                  </span>
                  <div className="min-w-0">
                    {showBlame && blame ? (
                      <p className="mb-0.5 flex flex-wrap gap-x-2 text-[10px] text-slate-500">
                        <span className="text-slate-400">
                          {blame.authorName}
                        </span>
                        <code title={blame.commitSha}>
                          {shortCommit(blame.commitSha)}
                        </code>
                        <time dateTime={blame.committedAt}>
                          {formatDateTime(blame.committedAt)}
                        </time>
                      </p>
                    ) : null}
                    <code className="block whitespace-pre text-slate-200">
                      {line || " "}
                    </code>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </div>
  );
}
