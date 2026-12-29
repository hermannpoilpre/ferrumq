import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../auth/AuthContext";
import { readSessionAuthorization } from "../auth/basic";
import { apiErrorResponse } from "../test/testUtils";
import { LoginPage } from "./LoginPage";

function renderLoginPage() {
  return render(
    <MemoryRouter initialEntries={["/login"]}>
      <AuthProvider>
        <LoginPage />
      </AuthProvider>
    </MemoryRouter>,
  );
}

function fillCredentials(username: string, password: string) {
  fireEvent.change(screen.getByLabelText(/Nom d’utilisateur/), {
    target: { value: username },
  });
  fireEvent.change(screen.getByLabelText(/Mot de passe/), {
    target: { value: password },
  });
}

describe("LoginPage", () => {
  it("renders the local administration login form", () => {
    renderLoginPage();

    expect(screen.getByText("FQ")).toBeInTheDocument();
    expect(screen.getByText("FerrumQ")).toBeInTheDocument();
    expect(screen.getByText("Code quality and security")).toBeInTheDocument();
    expect(screen.getByText("Administration locale")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 1, name: "Connexion" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Connectez-vous avec les identifiants administrateur configurés sur le serveur FerrumQ.",
      ),
    ).toBeInTheDocument();

    const username = screen.getByLabelText(/Nom d’utilisateur/);
    expect(username).toHaveAttribute("type", "text");
    expect(username).toHaveAttribute("name", "username");
    expect(username).toHaveAttribute("autocomplete", "username");
    expect(username).toBeRequired();
    expect(username).toBeEnabled();
    expect(username).toHaveFocus();

    const password = screen.getByLabelText(/Mot de passe/);
    expect(password).toHaveAttribute("type", "password");
    expect(password).toHaveAttribute("name", "password");
    expect(password).toHaveAttribute("autocomplete", "current-password");
    expect(password).toBeRequired();
    expect(password).toBeEnabled();

    expect(
      screen.getByRole("button", { name: "Se connecter" }),
    ).toBeEnabled();
    expect(
      screen.getByText(
        /La session est conservée uniquement dans cet onglet et le mot de passe n’est jamais enregistré\./,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(readSessionAuthorization()).toBeNull();
  });

  it("shows an accessible validation error for an empty submission and clears it on edit", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    renderLoginPage();
    fireEvent.click(screen.getByRole("button", { name: "Se connecter" }));

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(
      "Saisissez le nom d’utilisateur et le mot de passe.",
    );
    expect(alert).toHaveAttribute("id", "login-error");

    const username = screen.getByLabelText(/Nom d’utilisateur/);
    const password = screen.getByLabelText(/Mot de passe/);
    expect(username).toHaveAttribute("aria-describedby", "login-error");
    expect(password).toHaveAttribute("aria-describedby", "login-error");
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.change(username, { target: { value: "admin" } });

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(username).not.toHaveAttribute("aria-describedby");
    expect(password).not.toHaveAttribute("aria-describedby");
  });

  it("renders the authentication error and re-enables the form after a failed login", async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        apiErrorResponse(401, "unauthorized", "invalid admin credentials"),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderLoginPage();
    fillCredentials("admin", "wrong");
    fireEvent.click(screen.getByRole("button", { name: "Se connecter" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Nom d’utilisateur ou mot de passe incorrect.",
    );
    expect(screen.getByLabelText(/Nom d’utilisateur/)).toBeEnabled();
    expect(screen.getByLabelText(/Mot de passe/)).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Se connecter" }),
    ).toBeEnabled();
    expect(readSessionAuthorization()).toBeNull();
  });
});
