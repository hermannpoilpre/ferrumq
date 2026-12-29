import { PlaceholderPanel } from "../components/PlaceholderPanel";

export function ProjectsPage() {
  return (
    <PlaceholderPanel
      eyebrow="Lot 2"
      title="Projets"
      description="Le tableau de bord affichera ici les projets, leur dernier scan, leur couverture et le statut de la Quality Gate."
    >
      <ul className="grid gap-3 text-sm text-slate-300 sm:grid-cols-3">
        <li className="rounded-lg border border-slate-800 bg-slate-950/60 p-4">
          Synthèse des statuts PASS et FAIL
        </li>
        <li className="rounded-lg border border-slate-800 bg-slate-950/60 p-4">
          Couverture globale et nouveau code
        </li>
        <li className="rounded-lg border border-slate-800 bg-slate-950/60 p-4">
          Compteurs d’issues par sévérité
        </li>
      </ul>
    </PlaceholderPanel>
  );
}
