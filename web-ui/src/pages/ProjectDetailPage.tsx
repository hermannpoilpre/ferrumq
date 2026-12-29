import { useParams } from "react-router-dom";
import { PlaceholderPanel } from "../components/PlaceholderPanel";

export function ProjectDetailPage() {
  const { slug } = useParams();
  return (
    <PlaceholderPanel
      eyebrow="Lot 3"
      title={slug ? "Projet " + slug : "Projet"}
      description="L’historique des scans, les filtres, les paramètres du projet et la suppression seront ajoutés dans le lot 3."
    />
  );
}
