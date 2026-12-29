import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { encodeBasicAuthorization, readSessionAuthorization } from "./auth/basic";
import {
  TEST_AUTHORIZATION,
  apiErrorResponse,
  jsonResponse,
  makeProject,
  renderApp,
} from "./test/testUtils";

function fillLogin(username: string, password: string) {
  fireEvent.change(screen.getByLabelText(/Nom d’utilisateur/), {
    target: { value: username },
  });
  fireEvent.change(screen.getByLabelText(/Mot de passe/), {
    target: { value: password },
  });
  fireEvent.click(screen.getByRole("button", { name: "Se connecter" }));
}

describe("authentication flow", () => {
  it("redirects an unauthenticated visitor to the login page", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    renderApp({ initialPath: "/projects", authenticated: false });

    expect(
      screen.getByRole("heading", { level: 1, name: "Connexion" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Nom d’utilisateur/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Mot de passe/)).toHaveAttribute(
      "type",
      "password",
    );
    expect(
      screen.getByRole("button", { name: "Se connecter" }),
    ).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects an empty login submission without calling the API", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    renderApp({ initialPath: "/login", authenticated: false });
    fireEvent.click(screen.getByRole("button", { name: "Se connecter" }));

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Saisissez le nom d’utilisateur et le mot de passe.",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows an error and keeps the session empty for invalid credentials", async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        apiErrorResponse(401, "unauthorized", "invalid admin credentials"),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderApp({ initialPath: "/login", authenticated: false });
    fillLogin("admin", "wrong");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Nom d’utilisateur ou mot de passe incorrect.",
    );
    expect(readSessionAuthorization()).toBeNull();
    expect(
      screen.getByRole("heading", { level: 1, name: "Connexion" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Se connecter" }),
    ).toBeEnabled();

    const [, init] = fetchMock.mock.calls[0];
    expect(new Headers(init?.headers).get("Authorization")).toBe(
      encodeBasicAuthorization("admin", "wrong"),
    );
  });

  it("explains when the admin API is disabled", async () => {
    const fetchMock = vi.fn(async () =>
      apiErrorResponse(503, "service_unavailable", "admin API is disabled"),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderApp({ initialPath: "/login", authenticated: false });
    fillLogin("admin", "password");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "L’API d’administration est désactivée",
    );
    expect(readSessionAuthorization()).toBeNull();
  });

  it("disables the login form while credentials are being verified", async () => {
    let resolveFetch: (response: Response) => void = () => undefined;
    const pending = new Promise<Response>((resolve) => {
      resolveFetch = resolve;
    });
    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(pending)
      .mockResolvedValueOnce(jsonResponse([]));
    vi.stubGlobal("fetch", fetchMock);

    renderApp({ initialPath: "/login", authenticated: false });
    fillLogin("admin", "password");

    expect(
      screen.getByRole("button", { name: "Connexion…" }),
    ).toBeDisabled();
    expect(screen.getByLabelText(/Nom d’utilisateur/)).toBeDisabled();
    expect(screen.getByLabelText(/Mot de passe/)).toBeDisabled();

    resolveFetch(jsonResponse([]));
    expect(
      await screen.findByText("Aucun projet analysé pour le moment."),
    ).toBeInTheDocument();
  });

  it("stores the Basic session, redirects to projects and loads the dashboard", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(jsonResponse([makeProject()]));
    vi.stubGlobal("fetch", fetchMock);

    renderApp({ initialPath: "/login", authenticated: false });
    fillLogin("admin", "password");

    expect(
      await screen.findByRole("heading", { level: 1, name: "Projets" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("link", { name: "Core API" }),
    ).toBeInTheDocument();
    expect(readSessionAuthorization()).toBe(
      encodeBasicAuthorization("admin", "password"),
    );
    expect(
      screen.queryByRole("heading", { level: 1, name: "Connexion" }),
    ).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(
      new Headers(fetchMock.mock.calls[0][1]?.headers).get("Authorization"),
    ).toBe(encodeBasicAuthorization("admin", "password"));
    expect(
      new Headers(fetchMock.mock.calls[1][1]?.headers).get("Authorization"),
    ).toBe(encodeBasicAuthorization("admin", "password"));
  });

  it("returns to the originally requested route after login", async () => {
    const fetchMock = vi.fn(async () => jsonResponse([]));
    vi.stubGlobal("fetch", fetchMock);

    renderApp({ initialPath: "/quality-gates", authenticated: false });
    expect(
      screen.getByRole("heading", { level: 1, name: "Connexion" }),
    ).toBeInTheDocument();

    fillLogin("admin", "password");

    expect(
      await screen.findByRole("heading", { level: 1, name: "Quality Gates" }),
    ).toBeInTheDocument();
  });

  it("restores an existing session from sessionStorage", async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        jsonResponse([makeProject()]),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderApp({ initialPath: "/projects", authenticated: true });

    expect(
      await screen.findByRole("link", { name: "Core API" }),
    ).toBeInTheDocument();
    expect(
      new Headers(fetchMock.mock.calls[0][1]?.headers).get("Authorization"),
    ).toBe(TEST_AUTHORIZATION);
  });

  it("redirects an authenticated visitor away from the login page", async () => {
    const fetchMock = vi.fn(async () => jsonResponse([]));
    vi.stubGlobal("fetch", fetchMock);

    renderApp({ initialPath: "/login", authenticated: true });

    expect(
      await screen.findByRole("heading", { level: 1, name: "Projets" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { level: 1, name: "Connexion" }),
    ).not.toBeInTheDocument();
  });

  it("clears the session and returns to login on logout", async () => {
    const fetchMock = vi.fn(async () => jsonResponse([]));
    vi.stubGlobal("fetch", fetchMock);

    renderApp({ initialPath: "/projects", authenticated: true });
    await screen.findByRole("heading", { level: 1, name: "Projets" });

    fireEvent.click(screen.getByRole("button", { name: "Déconnexion" }));

    expect(
      await screen.findByRole("heading", { level: 1, name: "Connexion" }),
    ).toBeInTheDocument();
    expect(readSessionAuthorization()).toBeNull();
  });

  it("clears the session and returns to login when the dashboard receives a 401", async () => {
    const fetchMock = vi.fn(async () =>
      apiErrorResponse(401, "unauthorized", "invalid admin credentials"),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderApp({ initialPath: "/projects", authenticated: true });

    expect(
      await screen.findByRole("heading", { level: 1, name: "Connexion" }),
    ).toBeInTheDocument();
    expect(readSessionAuthorization()).toBeNull();
  });
});
