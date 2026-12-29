import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { readSessionAuthorization } from "../auth/basic";
import {
  apiErrorResponse,
  jsonResponse,
  makeProjectDetail,
  makeQualityGate,
  makeScan,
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

describe("ProjectDetailPage", () => {
  it("shows a loading state then renders project metadata, scans and settings", async () => {
    let resolveProject: (response: Response) => void = () => undefined;
    let resolveGates: (response: Response) => void = () => undefined;
    const projectPromise = new Promise<Response>((resolve) => {
      resolveProject = resolve;
    });
    const gatesPromise = new Promise<Response>((resolve) => {
      resolveGates = resolve;
    });
    stubFetch((url) => {
      if (isProjectUrl(url)) {
        return projectPromise;
      }
      if (isGatesUrl(url)) {
        return gatesPromise;
      }
    });

    renderApp({ initialPath: "/projects/core-api", authenticated: true });

    expect(
      screen.getByRole("status", { name: "Chargement du projet" }),
    ).toHaveTextContent("Chargement du projet…");

    const scan = makeScan({
      id: "scan-1",
      branch: "feature/clean",
      commitSha: "a1b2c3d4e5f6",
      pullRequestId: "42",
      status: "PASS",
      coveragePercent: 85.5,
      totalLines: 1000,
      coveredLines: 855,
      issueCounts: { error: 2, warning: 3, note: 4 },
      hasDiff: true,
      newCoveragePercent: 91.2,
      newLinesTotal: 40,
      newLinesCovered: 36,
      newIssueCounts: { error: 1, warning: 5, note: 2 },
      createdAt: "2026-12-29T18:23:00Z",
    });
    resolveProject(
      jsonResponse(
        makeProjectDetail({
          slug: "core-api",
          name: "Core API",
          defaultBranch: "develop",
          scmProjectPath: "acme/core-api",
          qualityGateId: "gate-2",
          analysisExclusions: ["**/*.sql", "tests/**"],
          coverageExclusions: ["src/generated/**"],
          scans: [scan],
        }),
      ),
    );
    resolveGates(
      jsonResponse([
        makeQualityGate(),
        makeQualityGate({
          id: "gate-2",
          name: "Strict",
          isDefault: false,
        }),
      ]),
    );

    const heading = await screen.findByRole("heading", {
      level: 1,
      name: "Core API",
    });
    expect(screen.getByText("Détail du projet")).toBeInTheDocument();
    const header = heading.closest("header");
    expect(header).not.toBeNull();
    const headerScope = within(header as HTMLElement);
    expect(headerScope.getByText("core-api")).toBeInTheDocument();
    expect(headerScope.getByText("develop")).toBeInTheDocument();
    expect(headerScope.getByText("acme/core-api")).toBeInTheDocument();
    expect(headerScope.getByText("Strict")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Retour aux projets/ }),
    ).toHaveAttribute("href", "/projects");

    const list = screen.getByRole("list", {
      name: "Historique des scans",
    });
    expect(within(list).getAllByRole("article")).toHaveLength(1);
    const article = within(list).getByRole("article", {
      name: "Scan a1b2c3d sur feature/clean",
    });
    expect(within(article).getByText("feature/clean")).toBeInTheDocument();
    expect(within(article).getByText("a1b2c3d")).toHaveAttribute(
      "title",
      "a1b2c3d4e5f6",
    );
    expect(within(article).getByText("PR 42")).toBeInTheDocument();
    expect(within(article).getByText("PASS")).toBeInTheDocument();
    const time = article.querySelector("time");
    expect(time).toHaveAttribute("dateTime", "2026-12-29T18:23:00Z");
    expect(time).not.toBeEmptyDOMElement();
    expect(
      within(article).getByRole("group", { name: "Couverture globale" }),
    ).toHaveTextContent("85,5 %");
    expect(
      within(article).getByRole("group", { name: "Couverture globale" }),
    ).toHaveTextContent("855 / 1000 lignes");
    expect(
      within(article).getByRole("group", { name: "Nouveau code" }),
    ).toHaveTextContent("91,2 %");
    expect(
      within(article).getByRole("group", { name: "Nouvelles issues" }),
    ).toHaveTextContent("1");
    expect(
      within(article).getByRole("link", { name: "Voir le scan" }),
    ).toHaveAttribute("href", "/projects/core-api/scans/scan-1");

    expect(screen.getByLabelText("Chemin SCM")).toHaveValue("acme/core-api");
    expect(screen.getByLabelText("Quality Gate")).toHaveValue("gate-2");
    expect(screen.getByLabelText("Exclusions d’analyse")).toHaveValue(
      "**/*.sql\ntests/**",
    );
    expect(screen.getByLabelText("Exclusions de couverture")).toHaveValue(
      "src/generated/**",
    );
  });

  it("filters scans by branch and pull request then resets the filters", async () => {
    const initialScan = makeScan({
      id: "scan-1",
      branch: "main",
      commitSha: "a1b2c3d4e5f6",
    });
    const filteredScan = makeScan({
      id: "scan-filtered",
      branch: "feature/clean",
      commitSha: "bbbbbbb123456",
      pullRequestId: "42",
    });
    const fetchMock = stubFetch((url) => {
      if (isGatesUrl(url)) {
        return jsonResponse([makeQualityGate()]);
      }
      if (isProjectUrl(url)) {
        if (
          url.searchParams.get("branch") === "feature/clean" &&
          url.searchParams.get("pullRequestId") === "42"
        ) {
          return jsonResponse(makeProjectDetail({ scans: [filteredScan] }));
        }
        return jsonResponse(makeProjectDetail({ scans: [initialScan] }));
      }
    });

    renderApp({ initialPath: "/projects/core-api", authenticated: true });

    expect(
      await screen.findByRole("article", { name: "Scan a1b2c3d sur main" }),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Branche"), {
      target: { value: " feature/clean " },
    });
    fireEvent.change(screen.getByLabelText("Pull request"), {
      target: { value: " 42 " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Filtrer" }));

    expect(
      await screen.findByRole("article", {
        name: "Scan bbbbbbb sur feature/clean",
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("article", { name: "Scan a1b2c3d sur main" }),
    ).not.toBeInTheDocument();

    const projectCalls = fetchCalls(fetchMock).filter((call) =>
      isProjectUrl(call.url),
    );
    expect(projectCalls).toHaveLength(2);
    expect(projectCalls[0].url.searchParams.get("limit")).toBe("20");
    expect(projectCalls[0].url.searchParams.get("offset")).toBe("0");
    expect(projectCalls[1].url.searchParams.get("branch")).toBe(
      "feature/clean",
    );
    expect(projectCalls[1].url.searchParams.get("pullRequestId")).toBe("42");
    expect(projectCalls[1].url.searchParams.get("limit")).toBe("20");
    expect(projectCalls[1].url.searchParams.get("offset")).toBe("0");

    fireEvent.click(screen.getByRole("button", { name: "Réinitialiser" }));

    expect(
      await screen.findByRole("article", { name: "Scan a1b2c3d sur main" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Branche")).toHaveValue("");
    expect(screen.getByLabelText("Pull request")).toHaveValue("");
    expect(
      screen.queryByRole("button", { name: "Réinitialiser" }),
    ).not.toBeInTheDocument();

    const allProjectCalls = fetchCalls(fetchMock).filter((call) =>
      isProjectUrl(call.url),
    );
    expect(allProjectCalls).toHaveLength(3);
    expect(allProjectCalls[2].url.searchParams.has("branch")).toBe(false);
    expect(allProjectCalls[2].url.searchParams.has("pullRequestId")).toBe(
      false,
    );
  });

  it("renders distinct empty states with and without active filters", async () => {
    stubFetch((url) => {
      if (isGatesUrl(url)) {
        return jsonResponse([makeQualityGate()]);
      }
      if (isProjectUrl(url)) {
        return jsonResponse(makeProjectDetail({ scans: [] }));
      }
    });

    renderApp({ initialPath: "/projects/core-api", authenticated: true });

    expect(
      await screen.findByText(
        "Aucun scan n’a encore été ingéré pour ce projet.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Réinitialiser" }),
    ).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Branche"), {
      target: { value: "release" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Filtrer" }));

    expect(
      await screen.findByText("Aucun scan ne correspond aux filtres."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Réinitialiser" }),
    ).toBeInTheDocument();
  });

  it("shows a scan history error and retries the filtered request", async () => {
    let filteredAttempts = 0;
    const fetchMock = stubFetch((url) => {
      if (isGatesUrl(url)) {
        return jsonResponse([makeQualityGate()]);
      }
      if (isProjectUrl(url)) {
        if (url.searchParams.get("branch") === "main") {
          filteredAttempts += 1;
          if (filteredAttempts === 1) {
            return apiErrorResponse(500, "internal_error", "boom");
          }
          return jsonResponse(
            makeProjectDetail({
              scans: [
                makeScan({
                  id: "scan-retry",
                  branch: "main",
                  commitSha: "ccccccc123456",
                }),
              ],
            }),
          );
        }
        return jsonResponse(makeProjectDetail());
      }
    });

    renderApp({ initialPath: "/projects/core-api", authenticated: true });
    await screen.findByRole("article", { name: "Scan a1b2c3d sur main" });

    fireEvent.change(screen.getByLabelText("Branche"), {
      target: { value: "main" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Filtrer" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Impossible de charger l’historique des scans (HTTP 500).",
    );
    fireEvent.click(within(alert).getByRole("button", { name: "Réessayer" }));

    expect(
      await screen.findByRole("article", { name: "Scan ccccccc sur main" }),
    ).toBeInTheDocument();
    expect(filteredAttempts).toBe(2);
    expect(
      fetchCalls(fetchMock).filter((call) => isProjectUrl(call.url)),
    ).toHaveLength(3);
  });

  it("loads more scans, reports a pagination error and retries on demand", async () => {
    const makePage = (start: number, count: number) =>
      Array.from({ length: count }, (_, index) => {
        const value = start + index;
        return makeScan({
          id: "scan-" + value,
          branch: "main",
          commitSha:
            (0x1000000 + value).toString(16) + "abcdef123456",
          createdAt:
            "2026-12-29T18:" + String(value).padStart(2, "0") + ":00Z",
        });
      });
    let resolveMore: (response: Response) => void = () => undefined;
    let moreAttempts = 0;
    const fetchMock = stubFetch((url) => {
      if (isGatesUrl(url)) {
        return jsonResponse([makeQualityGate()]);
      }
      if (isProjectUrl(url)) {
        const offset = Number(url.searchParams.get("offset") ?? "0");
        if (offset === 0) {
          return jsonResponse(makeProjectDetail({ scans: makePage(0, 20) }));
        }
        moreAttempts += 1;
        if (moreAttempts === 1) {
          return new Promise<Response>((resolve) => {
            resolveMore = resolve;
          });
        }
        return jsonResponse(makeProjectDetail({ scans: makePage(20, 5) }));
      }
    });

    renderApp({ initialPath: "/projects/core-api", authenticated: true });

    const loadMore = await screen.findByRole("button", {
      name: "Charger plus",
    });
    expect(screen.getAllByRole("article")).toHaveLength(20);

    fireEvent.click(loadMore);
    const loadingButton = await screen.findByRole("button", {
      name: "Chargement…",
    });
    expect(loadingButton).toBeDisabled();

    resolveMore(apiErrorResponse(500, "internal_error", "boom"));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Impossible de charger l’historique des scans (HTTP 500).",
    );

    fireEvent.click(within(alert).getByRole("button", { name: "Réessayer" }));

    await waitFor(() => {
      expect(screen.getAllByRole("article")).toHaveLength(25);
    });
    const lastArticle = screen.getByRole("article", {
      name: "Scan 1000018 sur main",
    });
    expect(
      within(lastArticle).getByRole("link", { name: "Voir le scan" }),
    ).toHaveAttribute("href", "/projects/core-api/scans/scan-24");
    expect(
      screen.queryByRole("button", { name: "Charger plus" }),
    ).not.toBeInTheDocument();
    expect(
      fetchCalls(fetchMock)
        .filter((call) => isProjectUrl(call.url))
        .map((call) => call.url.searchParams.get("offset")),
    ).toEqual(["0", "20", "20"]);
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
        return jsonResponse(makeProjectDetail());
      }
    });

    renderApp({ initialPath: "/projects/core-api", authenticated: true });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Impossible de charger le projet (HTTP 500).",
    );
    fireEvent.click(within(alert).getByRole("button", { name: "Réessayer" }));

    expect(
      await screen.findByRole("heading", { level: 1, name: "Core API" }),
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

    renderApp({ initialPath: "/projects/core-api", authenticated: true });

    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Projet introuvable",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Le projet demandé n’existe pas ou a été supprimé."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Retour aux projets/ }),
    ).toHaveAttribute("href", "/projects");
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

    renderApp({ initialPath: "/projects/core-api", authenticated: true });

    expect(
      await screen.findByRole("heading", { level: 1, name: "Connexion" }),
    ).toBeInTheDocument();
    expect(readSessionAuthorization()).toBeNull();
  });

  it("saves project settings, trims patterns and updates the gate label", async () => {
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

    renderApp({ initialPath: "/projects/core-api", authenticated: true });
    await screen.findByRole("heading", { level: 1, name: "Core API" });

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
    const header = screen
      .getByRole("heading", { level: 1, name: "Core API" })
      .closest("header");
    expect(header).not.toBeNull();
    expect(within(header as HTMLElement).getByText("Strict")).toBeInTheDocument();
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

    renderApp({ initialPath: "/projects/core-api", authenticated: true });
    await screen.findByRole("heading", { level: 1, name: "Core API" });

    fireEvent.click(
      screen.getByRole("button", { name: "Enregistrer les paramètres" }),
    );

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Impossible d’enregistrer les paramètres : vérifiez le chemin SCM, la Quality Gate et les motifs d’exclusion.",
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "Core API" }),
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

    renderApp({ initialPath: "/projects/core-api", authenticated: true });
    await screen.findByRole("heading", { level: 1, name: "Core API" });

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

    renderApp({ initialPath: "/projects/core-api", authenticated: true });
    await screen.findByRole("heading", { level: 1, name: "Core API" });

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

    renderApp({ initialPath: "/projects/core-api", authenticated: true });
    await screen.findByRole("heading", { level: 1, name: "Core API" });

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
      screen.getByRole("heading", { level: 1, name: "Core API" }),
    ).toBeInTheDocument();
  });
});
