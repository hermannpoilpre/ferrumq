import { Link, useParams } from "react-router-dom";
import { PlaceholderPanel } from "../components/PlaceholderPanel";

export function ScanDetailPage() {
  const { slug, scanId } = useParams();
  return (
    <PlaceholderPanel
      eyebrow="Lot 3"
      title="Rapport de scan"
      description="Le rapport détaillé affichera les métriques, les issues, les couvertures par fichier et la visionneuse de code avec blame."
    >
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-4">
          <dt className="text-slate-400">Projet</dt>
          <dd className="mt-1 font-medium text-slate-100">
            {slug ?? "Inconnu"}
          </dd>
        </div>
        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-4">
          <dt className="text-slate-400">Scan</dt>
          <dd className="mt-1 break-all font-medium text-slate-100">
            {scanId ?? "Inconnu"}
          </dd>
        </div>
      </dl>
      {slug ? (
        <Link
          to={"/projects/" + encodeURIComponent(slug)}
          className="mt-6 inline-flex text-sm font-medium text-amber-300 hover:text-amber-200"
        >
          Retour au projet
        </Link>
      ) : null}
    </PlaceholderPanel>
  );
}
