import { Link } from "react-router-dom";
import { PlaceholderPanel } from "../components/PlaceholderPanel";

export function NotFoundPage() {
  return (
    <PlaceholderPanel
      eyebrow="404"
      title="Page introuvable"
      description="La route demandée n’existe pas dans l’interface FerrumQ."
    >
      <Link
        to="/projects"
        className="inline-flex rounded-md bg-amber-400 px-4 py-2 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-300"
      >
        Retour aux projets
      </Link>
    </PlaceholderPanel>
  );
}
