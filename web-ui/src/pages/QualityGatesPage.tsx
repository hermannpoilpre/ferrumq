import { useEffect, useId, useState } from "react";
import { ApiError } from "../api/client";
import {
  deleteQualityGateErrorMessage,
  qualityGatesErrorMessage,
} from "../api/errors";
import type { QualityGate } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { QualityGateForm } from "../components/QualityGateForm";
import { qualityGateThresholdLines } from "../lib/qualityGate";

type GatesState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "success"; gates: QualityGate[] };

const primaryButtonClass =
  "inline-flex items-center justify-center rounded-lg bg-amber-400 px-4 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-300 disabled:cursor-wait disabled:opacity-70";

const secondaryButtonClass =
  "inline-flex items-center justify-center rounded-md border border-slate-700 px-4 py-2 text-sm font-medium text-slate-200 transition-colors hover:border-amber-400/60 hover:text-amber-200 disabled:cursor-wait disabled:opacity-60";

const dangerButtonClass =
  "inline-flex items-center justify-center rounded-md border border-rose-500/60 px-4 py-2 text-sm font-semibold text-rose-200 transition-colors hover:bg-rose-500/10 disabled:cursor-not-allowed disabled:opacity-50";

function projectCountLabel(count: number): string {
  if (count === 0) {
    return "Aucun projet rattaché";
  }
  if (count === 1) {
    return "1 projet rattaché";
  }
  return String(count) + " projets rattachés";
}

function attachedProjectsMessage(count: number): string {
  if (count === 1) {
    return "Suppression impossible : 1 projet est rattaché à cette Quality Gate.";
  }
  return (
    "Suppression impossible : " +
    String(count) +
    " projets sont rattachés à cette Quality Gate."
  );
}

export function QualityGatesPage() {
  const { api, logout } = useAuth();
  const titleId = useId();
  const [state, setState] = useState<GatesState>({ status: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const [formOpen, setFormOpen] = useState(false);
  const [editingGate, setEditingGate] = useState<QualityGate | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState<QualityGate | null>(
    null,
  );
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    api.listQualityGates().then(
      (gates) => {
        if (!cancelled) {
          setState({ status: "success", gates });
        }
      },
      (error: unknown) => {
        if (cancelled) {
          return;
        }
        if (error instanceof ApiError && error.status === 401) {
          logout();
          return;
        }
        setState({ status: "error", message: qualityGatesErrorMessage(error) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [api, logout, reloadKey]);

  function reloadGates() {
    setReloadKey((key) => key + 1);
  }

  function openCreate() {
    setFeedback(null);
    setDeleteError(null);
    setConfirmingDelete(null);
    setEditingGate(null);
    setFormOpen(true);
  }

  function openEdit(gate: QualityGate) {
    setFeedback(null);
    setDeleteError(null);
    setConfirmingDelete(null);
    setEditingGate(gate);
    setFormOpen(true);
  }

  function closeForm() {
    setFormOpen(false);
    setEditingGate(null);
  }

  function handleSaved(gate: QualityGate, mode: "created" | "updated") {
    setFormOpen(false);
    setEditingGate(null);
    setFeedback(
      mode === "created"
        ? "La Quality Gate « " + gate.name + " » a été créée."
        : "La Quality Gate « " + gate.name + " » a été modifiée.",
    );
    reloadGates();
  }

  function startDelete(gate: QualityGate) {
    setFeedback(null);
    setDeleteError(null);
    setConfirmingDelete(gate);
  }

  function cancelDelete() {
    setConfirmingDelete(null);
    setDeleteError(null);
  }

  async function confirmDelete() {
    if (!confirmingDelete || deletingId !== null) {
      return;
    }
    const gate = confirmingDelete;
    setDeletingId(gate.id);
    setDeleteError(null);
    try {
      await api.deleteQualityGate(gate.id);
      setConfirmingDelete(null);
      setFeedback("La Quality Gate « " + gate.name + " » a été supprimée.");
      reloadGates();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        logout();
        return;
      }
      setDeleteError(deleteQualityGateErrorMessage(error));
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <section aria-labelledby={titleId} className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-300">
            Administration
          </p>
          <h1
            id={titleId}
            className="mt-2 text-2xl font-semibold tracking-tight text-white sm:text-3xl"
          >
            Quality Gates
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-400">
            Définissez les seuils de qualité appliqués aux scans. Une seule
            Quality Gate est utilisée par défaut pour les projets qui n’en
            sélectionnent pas d’autre.
          </p>
        </div>
        {!formOpen ? (
          <button type="button" onClick={openCreate} className={primaryButtonClass}>
            Nouvelle Quality Gate
          </button>
        ) : null}
      </header>

      {feedback ? (
        <p
          role="status"
          className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-100"
        >
          {feedback}
        </p>
      ) : null}

      {formOpen ? (
        <QualityGateForm
          key={editingGate ? editingGate.id : "new-gate"}
          gate={editingGate}
          onSaved={handleSaved}
          onCancel={closeForm}
        />
      ) : null}

      {state.status === "loading" ? (
        <div
          role="status"
          aria-label="Chargement des Quality Gates"
          className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-900/50 p-6 text-sm text-slate-300"
        >
          <span
            aria-hidden="true"
            className="h-4 w-4 animate-spin rounded-full border-2 border-slate-600 border-t-amber-300"
          />
          <span>Chargement des Quality Gates…</span>
        </div>
      ) : null}

      {state.status === "error" ? (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-5 sm:p-6"
        >
          <p className="text-sm text-rose-100">{state.message}</p>
          <button
            type="button"
            onClick={reloadGates}
            className="mt-4 inline-flex items-center justify-center rounded-md border border-rose-400/50 px-4 py-2 text-sm font-medium text-rose-100 transition-colors hover:bg-rose-500/20"
          >
            Réessayer
          </button>
        </div>
      ) : null}

      {state.status === "success" ? (
        <div>
          <p className="text-sm text-slate-400" aria-live="polite">
            {state.gates.length === 0
              ? "Aucune Quality Gate"
              : state.gates.length === 1
                ? "1 Quality Gate"
                : String(state.gates.length) + " Quality Gates"}
          </p>
          {state.gates.length === 0 ? (
            <div className="mt-4 rounded-xl border border-dashed border-slate-700 bg-slate-950/40 p-6 text-center">
              <p className="text-sm text-slate-300">
                Aucune Quality Gate n’est configurée.
              </p>
            </div>
          ) : (
            <ul aria-label="Quality Gates" className="mt-4 space-y-4">
              {state.gates.map((gate) => {
                const thresholds = qualityGateThresholdLines(gate);
                const deleteBlocked =
                  gate.isDefault || gate.projectCount > 0;
                const confirming = confirmingDelete?.id === gate.id;
                return (
                  <li key={gate.id}>
                    <article
                      aria-label={"Quality Gate " + gate.name}
                      className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 sm:p-5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h2 className="break-words text-lg font-semibold text-white">
                              {gate.name}
                            </h2>
                            {gate.isDefault ? (
                              <span className="inline-flex items-center rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-200">
                                Par défaut
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-1 text-xs text-slate-400">
                            {projectCountLabel(gate.projectCount)}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openEdit(gate)}
                            disabled={deletingId !== null}
                            className={secondaryButtonClass}
                          >
                            Modifier
                          </button>
                          {!confirming ? (
                            <button
                              type="button"
                              onClick={() => startDelete(gate)}
                              disabled={deleteBlocked || deletingId !== null}
                              className={dangerButtonClass}
                            >
                              Supprimer
                            </button>
                          ) : null}
                        </div>
                      </div>

                      {thresholds.length > 0 ? (
                        <ul
                          aria-label={"Seuils de " + gate.name}
                          className="mt-4 flex flex-wrap gap-2"
                        >
                          {thresholds.map((threshold) => (
                            <li
                              key={threshold.key}
                              className="rounded-full border border-slate-700 bg-slate-900/70 px-3 py-1 text-xs text-slate-200"
                            >
                              {threshold.text}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="mt-4 text-sm text-slate-400">
                          Aucun seuil configuré.
                        </p>
                      )}

                      {gate.isDefault ? (
                        <p className="mt-3 text-xs text-slate-400">
                          La Quality Gate par défaut ne peut pas être supprimée.
                        </p>
                      ) : gate.projectCount > 0 ? (
                        <p className="mt-3 text-xs text-slate-400">
                          {attachedProjectsMessage(gate.projectCount)}
                        </p>
                      ) : null}

                      {confirming ? (
                        <div className="mt-4 rounded-lg border border-rose-500/40 bg-rose-500/10 p-4">
                          <p className="text-sm text-rose-100">
                            Supprimer définitivement la Quality Gate «{" "}
                            {gate.name} » ?
                          </p>
                          {deleteError ? (
                            <p
                              role="alert"
                              className="mt-3 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-100"
                            >
                              {deleteError}
                            </p>
                          ) : null}
                          <div className="mt-4 flex flex-wrap items-center gap-3">
                            <button
                              type="button"
                              onClick={confirmDelete}
                              disabled={deletingId === gate.id}
                              className="inline-flex items-center justify-center rounded-lg bg-rose-500 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-rose-400 disabled:cursor-wait disabled:opacity-60"
                            >
                              {deletingId === gate.id
                                ? "Suppression en cours…"
                                : "Supprimer définitivement"}
                            </button>
                            <button
                              type="button"
                              onClick={cancelDelete}
                              disabled={deletingId === gate.id}
                              className={secondaryButtonClass}
                            >
                              Annuler
                            </button>
                          </div>
                        </div>
                      ) : null}
                    </article>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}
    </section>
  );
}
