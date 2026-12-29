import { useId, useState } from "react";
import type { FormEvent } from "react";
import { ApiError } from "../api/client";
import { qualityGateMutationErrorMessage } from "../api/errors";
import type { QualityGate, QualityGatePayload } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import type { QualityGateThresholdValues } from "../lib/qualityGate";

type ThresholdField = keyof QualityGateThresholdValues;
type FieldName = "name" | ThresholdField;

interface ThresholdFieldConfig {
  field: ThresholdField;
  label: string;
  hint: string;
  max?: string;
  step?: string;
}

const THRESHOLD_FIELDS: ThresholdFieldConfig[] = [
  {
    field: "minNewCoverage",
    label: "Couverture du nouveau code (%)",
    hint: "Entre 0 et 100.",
    max: "100",
    step: "0.1",
  },
  {
    field: "maxNewErrors",
    label: "Erreurs sur le nouveau code",
    hint: "Entier supérieur ou égal à 0.",
    step: "1",
  },
  {
    field: "maxNewWarnings",
    label: "Avertissements sur le nouveau code",
    hint: "Entier supérieur ou égal à 0.",
    step: "1",
  },
  {
    field: "minCoverage",
    label: "Couverture globale (%)",
    hint: "Entre 0 et 100.",
    max: "100",
    step: "0.1",
  },
  {
    field: "maxErrors",
    label: "Erreurs",
    hint: "Entier supérieur ou égal à 0.",
    step: "1",
  },
  {
    field: "maxWarnings",
    label: "Avertissements",
    hint: "Entier supérieur ou égal à 0.",
    step: "1",
  },
];

const fieldClass =
  "mt-2 block w-full rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-2 text-sm text-slate-100 outline-none transition-colors placeholder:text-slate-500 focus:border-amber-400 focus:ring-2 focus:ring-amber-400/20 disabled:cursor-not-allowed disabled:opacity-60";

const primaryButtonClass =
  "inline-flex items-center justify-center rounded-lg bg-amber-400 px-4 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-300 disabled:cursor-wait disabled:opacity-70";

const secondaryButtonClass =
  "inline-flex items-center justify-center rounded-md border border-slate-700 px-4 py-2 text-sm font-medium text-slate-200 transition-colors hover:border-amber-400/60 hover:text-amber-200 disabled:cursor-wait disabled:opacity-60";

function thresholdText(value: number | null | undefined): string {
  return value === null || value === undefined ? "" : String(value);
}

function initialThresholds(
  gate: QualityGate | null,
): Record<ThresholdField, string> {
  return {
    minNewCoverage: thresholdText(gate?.minNewCoverage),
    maxNewErrors: thresholdText(gate?.maxNewErrors),
    maxNewWarnings: thresholdText(gate?.maxNewWarnings),
    minCoverage: thresholdText(gate?.minCoverage),
    maxErrors: thresholdText(gate?.maxErrors),
    maxWarnings: thresholdText(gate?.maxWarnings),
  };
}

function validateThreshold(
  field: ThresholdField,
  raw: string,
): { value: number | null; error?: string } {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { value: null };
  }
  const parsed = Number(trimmed);
  if (field === "minNewCoverage" || field === "minCoverage") {
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
      return {
        value: null,
        error: "La couverture doit être un nombre entre 0 et 100.",
      };
    }
    return { value: parsed };
  }
  if (!Number.isInteger(parsed) || parsed < 0) {
    return {
      value: null,
      error: "Le nombre doit être un entier supérieur ou égal à 0.",
    };
  }
  return { value: parsed };
}

function errorId(prefix: string, field: FieldName): string {
  return prefix + "-error-" + field;
}

export function QualityGateForm({
  gate,
  onSaved,
  onCancel,
}: {
  gate: QualityGate | null;
  onSaved: (gate: QualityGate, mode: "created" | "updated") => void;
  onCancel: () => void;
}) {
  const { api, logout } = useAuth();
  const prefix = useId();
  const [name, setName] = useState(gate?.name ?? "");
  const [isDefault, setIsDefault] = useState(gate?.isDefault ?? false);
  const [thresholds, setThresholds] = useState<Record<ThresholdField, string>>(
    () => initialThresholds(gate),
  );
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<FieldName, string>>
  >({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const titleId = prefix + "-title";

  function clearFieldError(field: FieldName) {
    setFieldErrors((current) => {
      if (!current[field]) {
        return current;
      }
      return { ...current, [field]: undefined };
    });
  }

  function handleThresholdChange(field: ThresholdField, value: string) {
    setThresholds((current) => ({ ...current, [field]: value }));
    clearFieldError(field);
    setSubmitError(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextErrors: Partial<Record<FieldName, string>> = {};
    const trimmedName = name.trim();
    if (trimmedName === "") {
      nextErrors.name = "Le nom est obligatoire.";
    } else if ([...trimmedName].length > 255) {
      nextErrors.name = "Le nom doit contenir au maximum 255 caractères.";
    }

    const parsed: QualityGateThresholdValues = {
      minNewCoverage: null,
      maxNewErrors: null,
      maxNewWarnings: null,
      minCoverage: null,
      maxErrors: null,
      maxWarnings: null,
    };
    for (const config of THRESHOLD_FIELDS) {
      const result = validateThreshold(config.field, thresholds[config.field]);
      if (result.error) {
        nextErrors[config.field] = result.error;
      } else {
        parsed[config.field] = result.value;
      }
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      setSubmitError(null);
      return;
    }

    const payload: QualityGatePayload = {
      name: trimmedName,
      isDefault: gate?.isDefault ? true : isDefault,
      ...parsed,
    };

    setSaving(true);
    setSubmitError(null);
    setFieldErrors({});
    try {
      const saved = gate
        ? await api.updateQualityGate(gate.id, payload)
        : await api.createQualityGate(payload);
      onSaved(saved, gate ? "updated" : "created");
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        logout();
        return;
      }
      setSubmitError(qualityGateMutationErrorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      aria-labelledby={titleId}
      className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 shadow-xl shadow-black/10 sm:p-6"
    >
      <h2 id={titleId} className="text-xl font-semibold tracking-tight text-white">
        {gate ? "Modifier la Quality Gate" : "Nouvelle Quality Gate"}
      </h2>
      <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-400">
        Laissez un seuil vide pour ne pas l’appliquer. Les seuils numériques
        sont évalués à chaque scan et figés dans son instantané.
      </p>

      {submitError ? (
        <p
          role="alert"
          className="mt-4 rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
        >
          {submitError}
        </p>
      ) : null}

      <form noValidate onSubmit={handleSubmit} className="mt-5 space-y-5">
        <div>
          <label
            htmlFor={prefix + "-name"}
            className="block text-sm font-medium text-slate-200"
          >
            Nom
          </label>
          <input
            id={prefix + "-name"}
            name="name"
            type="text"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              clearFieldError("name");
              setSubmitError(null);
            }}
            disabled={saving}
            autoComplete="off"
            aria-invalid={Boolean(fieldErrors.name)}
            aria-describedby={fieldErrors.name ? errorId(prefix, "name") : undefined}
            className={fieldClass}
          />
          {fieldErrors.name ? (
            <p
              id={errorId(prefix, "name")}
              className="mt-1.5 text-xs text-rose-300"
            >
              {fieldErrors.name}
            </p>
          ) : null}
        </div>

        <div>
          <label className="flex items-start gap-2.5 text-sm text-slate-200">
            <input
              type="checkbox"
              name="isDefault"
              checked={gate?.isDefault ? true : isDefault}
              onChange={(event) => {
                setIsDefault(event.target.checked);
                setSubmitError(null);
              }}
              disabled={saving || Boolean(gate?.isDefault)}
              className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-slate-950 accent-amber-400 disabled:opacity-60"
            />
            <span>Quality Gate par défaut</span>
          </label>
          {gate?.isDefault ? (
            <p className="mt-1.5 text-xs leading-5 text-slate-400">
              La Quality Gate par défaut ne peut pas être retirée. Marquez une
              autre Quality Gate par défaut pour la remplacer.
            </p>
          ) : null}
        </div>

        <fieldset className="space-y-4">
          <legend className="text-sm font-semibold text-slate-100">
            Seuils
          </legend>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {THRESHOLD_FIELDS.map((config) => {
              const id = prefix + "-" + config.field;
              const fieldError = fieldErrors[config.field];
              return (
                <div key={config.field}>
                  <label
                    htmlFor={id}
                    className="block text-sm font-medium text-slate-200"
                  >
                    {config.label}
                  </label>
                  <input
                    id={id}
                    name={config.field}
                    type="number"
                    inputMode="decimal"
                    min="0"
                    max={config.max}
                    step={config.step}
                    value={thresholds[config.field]}
                    onChange={(event) =>
                      handleThresholdChange(config.field, event.target.value)
                    }
                    disabled={saving}
                    aria-invalid={Boolean(fieldError)}
                    aria-describedby={
                      fieldError ? errorId(prefix, config.field) : undefined
                    }
                    className={fieldClass}
                  />
                  {fieldError ? (
                    <p
                      id={errorId(prefix, config.field)}
                      className="mt-1.5 text-xs text-rose-300"
                    >
                      {fieldError}
                    </p>
                  ) : (
                    <p className="mt-1.5 text-xs text-slate-500">
                      {config.hint}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </fieldset>

        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={saving} className={primaryButtonClass}>
            {saving
              ? "Enregistrement en cours…"
              : gate
                ? "Enregistrer les modifications"
                : "Créer la Quality Gate"}
          </button>
          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            className={secondaryButtonClass}
          >
            Annuler
          </button>
        </div>
      </form>
    </section>
  );
}
