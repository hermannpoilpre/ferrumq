import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { NotFoundPage } from "./NotFoundPage";

describe("NotFoundPage", () => {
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
