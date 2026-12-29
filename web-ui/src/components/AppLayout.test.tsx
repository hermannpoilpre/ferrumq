import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { AuthProvider } from "../auth/AuthContext";
import {
  readSessionAuthorization,
  storeSessionAuthorization,
} from "../auth/basic";
import { TEST_AUTHORIZATION } from "../test/testUtils";
import { AppLayout } from "./AppLayout";

function renderLayoutAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/projects" element={<div>Contenu projets</div>} />
            <Route
              path="/quality-gates"
              element={<div>Contenu quality gates</div>}
            />
          </Route>
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );
}

describe("AppLayout", () => {
  it("renders the brand, main navigation, logout action and routed content", () => {
    renderLayoutAt("/projects");

    const brandLink = screen.getByRole("link", { name: /FerrumQ/ });
    expect(brandLink).toHaveAttribute("href", "/projects");
    expect(screen.getByText("FQ")).toBeInTheDocument();
    expect(screen.getByText("Code quality and security")).toBeInTheDocument();

    const navigation = screen.getByRole("navigation", {
      name: "Navigation principale",
    });
    const projectsLink = within(navigation).getByRole("link", {
      name: "Projets",
    });
    const qualityGatesLink = within(navigation).getByRole("link", {
      name: "Quality Gates",
    });
    expect(projectsLink).toHaveAttribute("href", "/projects");
    expect(projectsLink).toHaveAttribute("aria-current", "page");
    expect(qualityGatesLink).toHaveAttribute("href", "/quality-gates");
    expect(qualityGatesLink).not.toHaveAttribute("aria-current");
    expect(screen.getByText("Administrateur")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Déconnexion" }),
    ).toBeInTheDocument();

    const main = screen.getByRole("main");
    expect(within(main).getByText("Contenu projets")).toBeInTheDocument();
  });

  it("marks the current route as active and renders the matching outlet", () => {
    renderLayoutAt("/quality-gates");

    const navigation = screen.getByRole("navigation", {
      name: "Navigation principale",
    });
    const projectsLink = within(navigation).getByRole("link", {
      name: "Projets",
    });
    const qualityGatesLink = within(navigation).getByRole("link", {
      name: "Quality Gates",
    });

    expect(projectsLink).not.toHaveAttribute("aria-current");
    expect(qualityGatesLink).toHaveAttribute("aria-current", "page");
    expect(qualityGatesLink).toHaveClass("bg-slate-800", "text-amber-300");
    expect(projectsLink).toHaveClass("text-slate-300");

    expect(screen.getByText("Contenu quality gates")).toBeInTheDocument();
    expect(screen.queryByText("Contenu projets")).not.toBeInTheDocument();
  });

  it("clears the stored session when clicking logout", () => {
    storeSessionAuthorization(TEST_AUTHORIZATION);
    renderLayoutAt("/projects");

    fireEvent.click(screen.getByRole("button", { name: "Déconnexion" }));

    expect(readSessionAuthorization()).toBeNull();
  });
});
