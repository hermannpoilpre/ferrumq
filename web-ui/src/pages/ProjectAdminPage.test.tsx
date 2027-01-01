import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { readSessionAuthorization } from "../auth/basic";
import {
  apiErrorResponse,
  jsonResponse,
  makeProjectDetail,
  makeQualityGate,
  noContentResponse,
  renderApp,
} from "../test/testUtils";

type FetchHandler = (
  url: URL,
  method: string,
  init?: RequestInit,
) => Response | Promise<Response> | undefined;

function stubFetch(handler: FetchHandler) {
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const raw =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      const url = new URL(raw, "http://localhost");
      const method = (init?.method ?? "GET").toUpperCase();
      const response = await handler(url, method, init);
      if (!response) {
        throw new Error(
          "Unexpected fetch " + method + " " + url.pathname + url.search,
        );
      }
      return response;
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function fetchCalls(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mock.calls.map(([input, init]) => {
    const raw =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : (input as Request).url;
    const requestInit = init as RequestInit | undefined;
    return {
      url: new URL(raw, "http://localhost"),
      method: (requestInit?.method ?? "GET").toUpperCase(),
      body: requestInit?.body,
    };
  });
}

function isProjectUrl(url: URL): boolean {
  return url.pathname === "/api/v1/projects/core-api";
}

function isAdminProjectUrl(url: URL): boolean {
  return url.pathname === "/api/v1/admin/projects/core-api";
}

function isGatesUrl(url: URL): boolean {
  return url.pathname === "/api/v1/admin/quality-gates";
}

describe("ProjectAdminPage", () => {
  it("loads the project with limit 1 and renders the administration sections", async () => {
    const fetchMock = stubFetch((url) => {
      if (isGatesUrl(url)) {
        return jsonResponse([makeQualityGate()]);
      }
      if (isProjectUrl(url)) {
        return jsonResponse(
          makeProjectDetail({
            scmProjectPath: "acme/core-api",
            scans: [],
          }),
        );
      }
    });

    renderApp({ initialPath: "/projects/core-api/admin", authenticated: true });

    expect(
      screen.getByRole("status", { name: "Chargement du projet" }),
    ).toHaveTextContent("Chargement du projet…");

    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Administration du projet",
      }),
    ).toBeInTheDocument();
    const breadcrumb = screen.getByRole("navigation", {
      name: "Fil d’Ariane",
    });
    expect(
      within(breadcrumb).getByRole("link", { name: "Projets" }),
    ).toHaveAttribute("href", "/projects");
    expect(
      within(breadcrumb).getByRole("link", { name: "Core API" }),
    ).toHaveAttribute("href", "/projects/core-api");
    expect(within(breadcrumb).getByText("Administration")).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      screen.getByRole("heading", { name: "Paramètres du projet" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Supprimer le projet" }),
    ).toBeInTheDocument();

    const projectCalls = fetchCalls(fetchMock).filter((call) =>
      isProjectUrl(call.url),
    );
    expect(projectCalls).toHaveLength(1);
    expect(projectCalls[0].url.searchParams.get("limit")).toBe("1");
    expect(projectCalls[0].url.searchParams.get("offset")).toBe("0");
  });

  it("saves project settings, trims patterns and keeps the page state", async () => {
    let savedBody: unknown = null;
    const fetchMock = stubFetch((url, method, init) => {
      if (isGatesUrl(url)) {
        return jsonResponse([
          makeQualityGate(),
          makeQualityGate({
            id: "gate-2",
            name: "Strict",
            isDefault: false,
          }),
        ]);
      }
      if (isProjectUrl(url)) {
        return jsonResponse(
          makeProjectDetail({
            scmProjectPath: "acme/core-api",
            qualityGateId: "gate-1",
            analysisExclusions: ["**/*.sql"],
            coverageExclusions: ["src/generated/**"],
            scans: [],
          }),
        );
      }
      if (isAdminProjectUrl(url) && method === "PATCH") {
        const body = JSON.parse(String(init?.body)) as {
          scmProjectPath: string | null;
          qualityGateId: string;
          analysisExclusions: string[];
          coverageExclusions: string[];
        };
        savedBody = body;
        return jsonResponse({
          id: "project-1",
          slug: "core-api",
          name: "Core API",
          defaultBranch: "main",
          scmProjectPath: body.scmProjectPath,
          qualityGateId: body.qualityGateId,
          analysisExclusions: body.analysisExclusions,
          coverageExclusions: body.coverageExclusions,
        });
      }
    });

    renderApp({ initialPath: "/projects/core-api/admin", authenticated: true });
    await screen.findByRole("heading", {
      level: 1,
      name: "Administration du projet",
    });

    fireEvent.change(screen.getByLabelText("Chemin SCM"), {
      target: { value: " acme/new-project " },
    });
    fireEvent.change(screen.getByLabelText("Quality Gate"), {
      target: { value: "gate-2" },
    });
    fireEvent.change(screen.getByLabelText("Exclusions d’analyse"), {
      target: { value: "**/*.sql\n\n tests/** \n" },
    });
    fireEvent.change(screen.getByLabelText("Exclusions de couverture"), {
      target: { value: " src/generated/** \n migrations/**\n" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Enregistrer les paramètres" }),
    );

    expect(
      await screen.findByText("Paramètres enregistrés."),
    ).toBeInTheDocument();
    expect(savedBody).toEqual({
      scmProjectPath: "acme/new-project",
      qualityGateId: "gate-2",
      analysisExclusions: ["**/*.sql", "tests/**"],
      coverageExclusions: ["src/generated/**", "migrations/**"],
    });
    expect(screen.getByLabelText("Exclusions d’analyse")).toHaveValue(
      "**/*.sql\ntests/**",
    );
    expect(screen.getByLabelText("Exclusions de couverture")).toHaveValue(
      "src/generated/**\nmigrations/**",
    );

    const patchCall = fetchCalls(fetchMock).find(
      (call) => call.method === "PATCH",
    );
    expect(patchCall?.url.pathname).toBe("/api/v1/admin/projects/core-api");
    expect(JSON.parse(String(patchCall?.body))).toEqual(savedBody);
  });

  it("shows a settings validation error without leaving the page", async () => {
    stubFetch((url, method) => {
      if (isGatesUrl(url)) {
        return jsonResponse([makeQualityGate()]);
      }
      if (isProjectUrl(url)) {
        return jsonResponse(makeProjectDetail({ scans: [] }));
      }
      if (isAdminProjectUrl(url) && method === "PATCH") {
        return apiErrorResponse(
          400,
          "validation_error",
          "invalid glob pattern",
        );
      }
    });

    renderApp({ initialPath: "/projects/core-api/admin", authenticated: true });
    await screen.findByRole("heading", {
      level: 1,
      name: "Administration du projet",
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Enregistrer les paramètres" }),
    );

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Impossible d’enregistrer les paramètres : vérifiez le chemin SCM, la Quality Gate et les motifs d’exclusion.",
    );
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Administration du projet",
      }),
    ).toBeInTheDocument();
  });

  it("logs out when saving settings returns 401", async () => {
    stubFetch((url, method) => {
      if (isGatesUrl(url)) {
        return jsonResponse([makeQualityGate()]);
      }
      if (isProjectUrl(url)) {
        return jsonResponse(makeProjectDetail({ scans: [] }));
      }
      if (isAdminProjectUrl(url) && method === "PATCH") {
        return apiErrorResponse(
          401,
          "unauthorized",
          "invalid admin credentials",
        );
      }
    });

    renderApp({ initialPath: "/projects/core-api/admin", authenticated: true });
    await screen.findByRole("heading", {
      level: 1,
      name: "Administration du projet",
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Enregistrer les paramètres" }),
    );

    expect(
      await screen.findByRole("heading", { level: 1, name: "Connexion" }),
    ).toBeInTheDocument();
    expect(readSessionAuthorization()).toBeNull();
  });

  it("requires the exact slug before deleting the project and redirects", async () => {
    const fetchMock = stubFetch((url, method) => {
      if (isGatesUrl(url)) {
        return jsonResponse([makeQualityGate()]);
      }
      if (isProjectUrl(url) && method === "GET") {
        return jsonResponse(makeProjectDetail({ scans: [] }));
      }
      if (isAdminProjectUrl(url) && method === "DELETE") {
        return noContentResponse();
      }
      if (url.pathname === "/api/v1/projects" && method === "GET") {
        return jsonResponse([]);
      }
    });

    renderApp({ initialPath: "/projects/core-api/admin", authenticated: true });
    await screen.findByRole("heading", {
      level: 1,
      name: "Administration du projet",
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Supprimer le projet" }),
    );
    const confirmation = screen.getByLabelText("Confirmation du slug");
    const deleteButton = screen.getByRole("button", {
      name: "Supprimer définitivement",
    });
    expect(deleteButton).toBeDisabled();

    fireEvent.change(confirmation, { target: { value: "core" } });
    expect(deleteButton).toBeDisabled();
    expect(
      fetchCalls(fetchMock).some((call) => call.method === "DELETE"),
    ).toBe(false);

    fireEvent.change(confirmation, { target: { value: "core-api" } });
    expect(deleteButton).toBeEnabled();
    fireEvent.click(deleteButton);

    expect(
      await screen.findByRole("heading", { level: 1, name: "Projets" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("Aucun projet analysé pour le moment."),
    ).toBeInTheDocument();
    const deleteCall = fetchCalls(fetchMock).find(
      (call) => call.method === "DELETE",
    );
    expect(deleteCall?.url.pathname).toBe("/api/v1/admin/projects/core-api");
  });

  it("shows a deletion error when the project is already gone", async () => {
    stubFetch((url, method) => {
      if (isGatesUrl(url)) {
        return jsonResponse([makeQualityGate()]);
      }
      if (isProjectUrl(url) && method === "GET") {
        return jsonResponse(makeProjectDetail({ scans: [] }));
      }
      if (isAdminProjectUrl(url) && method === "DELETE") {
        return apiErrorResponse(404, "not_found", "project not found");
      }
    });

    renderApp({ initialPath: "/projects/core-api/admin", authenticated: true });
    await screen.findByRole("heading", {
      level: 1,
      name: "Administration du projet",
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Supprimer le projet" }),
    );
    fireEvent.change(screen.getByLabelText("Confirmation du slug"), {
      target: { value: "core-api" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Supprimer définitivement" }),
    );

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Ce projet n’existe plus.");
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Administration du projet",
      }),
    ).toBeInTheDocument();
  });

  it("shows a project loading error and retries", async () => {
    let projectAttempts = 0;
    const fetchMock = stubFetch((url) => {
      if (isGatesUrl(url)) {
        return jsonResponse([makeQualityGate()]);
      }
      if (isProjectUrl(url)) {
        projectAttempts += 1;
        if (projectAttempts === 1) {
          return apiErrorResponse(500, "internal_error", "boom");
        }
        return jsonResponse(makeProjectDetail({ scans: [] }));
      }
    });

    renderApp({ initialPath: "/projects/core-api/admin", authenticated: true });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Impossible de charger le projet (HTTP 500).",
    );
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));

    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Administration du projet",
      }),
    ).toBeInTheDocument();
    expect(projectAttempts).toBe(2);
    expect(
      fetchCalls(fetchMock).filter((call) => isProjectUrl(call.url)),
    ).toHaveLength(2);
  });

  it("renders a not found state for an unknown project", async () => {
    stubFetch((url) => {
      if (isGatesUrl(url)) {
        return jsonResponse([makeQualityGate()]);
      }
      if (isProjectUrl(url)) {
        return apiErrorResponse(404, "not_found", "project not found");
      }
    });

    renderApp({ initialPath: "/projects/core-api/admin", authenticated: true });

    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Projet introuvable",
      }),
    ).toBeInTheDocument();
    const breadcrumb = screen.getByRole("navigation", {
      name: "Fil d’Ariane",
    });
    expect(
      within(breadcrumb).getByRole("link", { name: "Projets" }),
    ).toHaveAttribute("href", "/projects");
    expect(
      within(breadcrumb).getByRole("link", { name: "core-api" }),
    ).toHaveAttribute("href", "/projects/core-api");
    expect(within(breadcrumb).getByText("Administration")).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      screen.queryByRole("heading", { name: "Paramètres du projet" }),
    ).not.toBeInTheDocument();
  });

  it("logs out when loading the project returns 401", async () => {
    stubFetch((url) => {
      if (isGatesUrl(url) || isProjectUrl(url)) {
        return apiErrorResponse(
          401,
          "unauthorized",
          "invalid admin credentials",
        );
      }
    });

    renderApp({ initialPath: "/projects/core-api/admin", authenticated: true });

    expect(
      await screen.findByRole("heading", { level: 1, name: "Connexion" }),
    ).toBeInTheDocument();
    expect(readSessionAuthorization()).toBeNull();
  });
});
