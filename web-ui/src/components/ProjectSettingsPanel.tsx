import { useId, useState } from "react";
import type { FormEvent } from "react";
import { ApiError } from "../api/client";
import { projectSettingsErrorMessage } from "../api/errors";
import type {
  ProjectDetail,
  ProjectResponse,
  QualityGate,
} from "../api/types";
import { useAuth } from "../auth/AuthContext";

const inputClass =
  "mt-2 block w-full rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-2.5 text-sm text-slate-100 outline-none transition-colors placeholder:text-slate-500 focus:border-amber-400 focus:ring-2 focus:ring-amber-400/20 disabled:cursor-not-allowed disabled:opacity-60";

const secondaryButtonClass =
  "inline-flex items-center justify-center rounded-md border border-slate-700 px-4 py-2 text-sm font-medium text-slate-200 transition-colors hover:border-amber-400/60 hover:text-amber-200 disabled:cursor-wait disabled:opacity-60";

function parsePatterns(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

interface ProjectSettingsPanelProps {
  project: ProjectDetail;
  gates: QualityGate[];
  onUpdated: (project: ProjectResponse) => void;
}

export function ProjectSettingsPanel({
  project,
  gates,
  onUpdated,
}: ProjectSettingsPanelProps) {
  const { api, logout } = useAuth();
  const idPrefix = useId();
  const [scmPath, setScmPath] = useState(project.scmProjectPath ?? "");
  const [gateId, setGateId] = useState(project.qualityGateId ?? "");
  const [analysisExclusions, setAnalysisExclusions] = useState(
    project.analysisExclusions.join("\n"),
  );
  const [coverageExclusions, setCoverageExclusions] = useState(
    project.coverageExclusions.join("\n"),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  function clearFeedback() {
    setError(null);
    setSuccess(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    clearFeedback();
    setSaving(true);
    try {
      const updated = await api.updateProject(project.slug, {
        scmProjectPath: scmPath.trim() || null,
        qualityGateId: gateId,
        analysisExclusions: parsePatterns(analysisExclusions),
        coverageExclusions: parsePatterns(coverageExclusions),
      });
      setScmPath(updated.scmProjectPath ?? "");
      setGateId(updated.qualityGateId ?? "");
      setAnalysisExclusions(updated.analysisExclusions.join("\n"));
      setCoverageExclusions(updated.coverageExclusions.join("\n"));
      setSuccess("Paramètres enregistrés.");
      onUpdated(updated);
    } catch (saveError) {
      if (saveError instanceof ApiError && saveError.status === 401) {
        logout();
        return;
      }
      setError(projectSettingsErrorMessage(saveError));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      aria-labelledby={idPrefix + "-title"}
      className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 shadow-xl shadow-black/10 sm:p-6"
    >
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-300">
        Administration
      </p>
      <h2
        id={idPrefix + "-title"}
        className="mt-2 text-xl font-semibold tracking-tight text-white"
      >
        Paramètres du projet
      </h2>
      <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-400">
        Configurez le chemin SCM, la Quality Gate et les exclusions appliquées
        lors des prochaines analyses.
      </p>

      <form
        onSubmit={handleSubmit}
        noValidate
        className="mt-6 space-y-5"
        aria-label="Paramètres du projet"
      >
        {error ? (
          <p
            role="alert"
            className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
          >
            {error}
          </p>
        ) : null}
        {success ? (
          <p
            role="status"
            className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200"
          >
            {success}
          </p>
        ) : null}

        <div className="grid gap-5 lg:grid-cols-2">
          <div>
            <label
              htmlFor={idPrefix + "-scm-path"}
              className="block text-sm font-medium text-slate-200"
            >
              Chemin SCM
            </label>
            <input
              id={idPrefix + "-scm-path"}
              name="scmProjectPath"
              type="text"
              value={scmPath}
              onChange={(event) => {
                setScmPath(event.target.value);
                clearFeedback();
              }}
              disabled={saving}
              placeholder="organisation/projet"
              aria-describedby={idPrefix + "-scm-path-help"}
              className={inputClass}
            />
            <p
              id={idPrefix + "-scm-path-help"}
              className="mt-1.5 text-xs leading-5 text-slate-400"
            >
              Requis pour la résolution automatique des diffs et l’inspection du
              code source.
            </p>
          </div>

          <div>
            <label
              htmlFor={idPrefix + "-quality-gate"}
              className="block text-sm font-medium text-slate-200"
            >
              Quality Gate
            </label>
            <select
              id={idPrefix + "-quality-gate"}
              name="qualityGateId"
              value={gateId}
              onChange={(event) => {
                setGateId(event.target.value);
                clearFeedback();
              }}
              disabled={saving}
              className={inputClass}
            >
              <option value="">Quality Gate par défaut</option>
              {gates.map((gate) => (
                <option key={gate.id} value={gate.id}>
                  {gate.name}
                  {gate.isDefault && !/d[ée]faut/i.test(gate.name)
                    ? " (défaut)"
                    : ""}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid gap-5 lg:grid-cols-2">
          <div>
            <label
              htmlFor={idPrefix + "-analysis-exclusions"}
              className="block text-sm font-medium text-slate-200"
            >
              Exclusions d’analyse
            </label>
            <textarea
              id={idPrefix + "-analysis-exclusions"}
              name="analysisExclusions"
              rows={4}
              value={analysisExclusions}
              onChange={(event) => {
                setAnalysisExclusions(event.target.value);
                clearFeedback();
              }}
              disabled={saving}
              placeholder={"**/*.sql\ntests/**"}
              aria-describedby={idPrefix + "-analysis-exclusions-help"}
              className={inputClass + " font-mono text-xs"}
            />
            <p
              id={idPrefix + "-analysis-exclusions-help"}
              className="mt-1.5 text-xs leading-5 text-slate-400"
            >
              Un motif glob par ligne. Les fichiers correspondants sont écartés
              avant le traitement SARIF.
            </p>
          </div>

          <div>
            <label
              htmlFor={idPrefix + "-coverage-exclusions"}
              className="block text-sm font-medium text-slate-200"
            >
              Exclusions de couverture
            </label>
            <textarea
              id={idPrefix + "-coverage-exclusions"}
              name="coverageExclusions"
              rows={4}
              value={coverageExclusions}
              onChange={(event) => {
                setCoverageExclusions(event.target.value);
                clearFeedback();
              }}
              disabled={saving}
              placeholder={"src/generated/**\nmigrations/**"}
              aria-describedby={idPrefix + "-coverage-exclusions-help"}
              className={inputClass + " font-mono text-xs"}
            />
            <p
              id={idPrefix + "-coverage-exclusions-help"}
              className="mt-1.5 text-xs leading-5 text-slate-400"
            >
              Un motif glob par ligne. Les fichiers correspondants sont exclus
              du calcul de couverture.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center justify-center rounded-lg bg-amber-400 px-4 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-300 disabled:cursor-wait disabled:opacity-70"
          >
            {saving ? "Enregistrement…" : "Enregistrer les paramètres"}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => {
              setScmPath(project.scmProjectPath ?? "");
              setGateId(project.qualityGateId ?? "");
              setAnalysisExclusions(project.analysisExclusions.join("\n"));
              setCoverageExclusions(project.coverageExclusions.join("\n"));
              clearFeedback();
            }}
            className={secondaryButtonClass}
          >
            Rétablir
          </button>
        </div>
      </form>
    </section>
  );
}
