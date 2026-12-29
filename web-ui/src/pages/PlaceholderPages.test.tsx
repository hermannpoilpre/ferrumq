import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { NotFoundPage } from "./NotFoundPage";
import { ProjectDetailPage } from "./ProjectDetailPage";
import { ProjectsPage } from "./ProjectsPage";
import { QualityGatesPage } from "./QualityGatesPage";
import { ScanDetailPage } from "./ScanDetailPage";

describe("pages placeholder", () => {
  it("renders the projects placeholder", () => {
    render(<ProjectsPage />);

    expect(screen.getByText("Lot 2")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 1, name: "Projets" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Le tableau de bord affichera ici les projets, leur dernier scan, leur couverture et le statut de la Quality Gate.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Synthèse des statuts PASS et FAIL"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Couverture globale et nouveau code"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Compteurs d’issues par sévérité"),
    ).toBeInTheDocument();
  });

  it("renders the project detail placeholder with the route slug", () => {
    render(
      <MemoryRouter initialEntries={["/projects/core-api"]}>
        <Routes>
          <Route path="/projects/:slug" element={<ProjectDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText("Lot 3")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 1, name: "Projet core-api" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "L’historique des scans, les filtres, les paramètres du projet et la suppression seront ajoutés dans le lot 3.",
      ),
    ).toBeInTheDocument();
  });

  it("falls back to a generic project title without a slug", () => {
    render(
      <MemoryRouter>
        <ProjectDetailPage />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole("heading", { level: 1, name: "Projet" }),
    ).toBeInTheDocument();
  });

  it("renders the scan detail placeholder with route context and back link", () => {
    render(
      <MemoryRouter
        initialEntries={["/projects/core-api/scans/scan-42"]}
      >
        <Routes>
          <Route
            path="/projects/:slug/scans/:scanId"
            element={<ScanDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(
      screen.getByRole("heading", { level: 1, name: "Rapport de scan" }),
    ).toBeInTheDocument();
    expect(screen.getByText("core-api")).toBeInTheDocument();
    expect(screen.getByText("scan-42")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Retour au projet" }),
    ).toHaveAttribute("href", "/projects/core-api");
  });

  it("renders fallback values and hides the back link without project context", () => {
    render(
      <MemoryRouter>
        <ScanDetailPage />
      </MemoryRouter>,
    );

    expect(screen.getAllByText("Inconnu")).toHaveLength(2);
    expect(
      screen.queryByRole("link", { name: "Retour au projet" }),
    ).not.toBeInTheDocument();
  });

  it("renders the quality gates placeholder", () => {
    render(<QualityGatesPage />);

    expect(screen.getByText("Lot 4")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 1, name: "Quality Gates" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "La gestion des Quality Gates permettra de créer, modifier, définir par défaut ou supprimer les règles de qualité.",
      ),
    ).toBeInTheDocument();
  });

  it("renders the not found placeholder with a link to projects", () => {
    render(
      <MemoryRouter>
        <NotFoundPage />
      </MemoryRouter>,
    );

    expect(screen.getByText("404")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 1, name: "Page introuvable" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "La route demandée n’existe pas dans l’interface FerrumQ.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Retour aux projets" }),
    ).toHaveAttribute("href", "/projects");
  });
});
