import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { readSessionAuthorization } from "../auth/basic";
import {
  TEST_AUTHORIZATION,
  apiErrorResponse,
  jsonResponse,
  makeProject,
  makeScan,
  renderApp,
} from "../test/testUtils";

describe("ProjectsPage", () => {
  it("shows a loading state before rendering the empty list", async () => {
    let resolveFetch: (response: Response) => void = () => undefined;
    const pending = new Promise<Response>((resolve) => {
      resolveFetch = resolve;
    });
    const fetchMock = vi.fn(() => pending);
    vi.stubGlobal("fetch", fetchMock);

    renderApp({ initialPath: "/projects", authenticated: true });

    expect(
      screen.getByRole("heading", { level: 1, name: "Projets" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Chargement des projets…",
    );

    resolveFetch(jsonResponse([]));

    expect(
      await screen.findByText("Aucun projet analysé pour le moment."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("status", { name: /Chargement/ }),
    ).not.toBeInTheDocument();
  });

  it("renders project metrics, last scans and empty-scan projects", async () => {
    const passScan = makeScan({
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
    const failScan = makeScan({
      id: "scan-2",
      branch: "main",
      commitSha: "f9e8d7c6b5a4",
      status: "FAIL",
      coveragePercent: 62,
      totalLines: 500,
      coveredLines: 310,
      issueCounts: { error: 6, warning: 0, note: 1 },
      hasDiff: false,
      newCoveragePercent: null,
      newLinesTotal: null,
      newLinesCovered: null,
      newIssueCounts: null,
    });
    const fetchMock = vi.fn(async () =>
      jsonResponse([
        makeProject({
          id: "project-1",
          slug: "core-api",
          name: "Core API",
          defaultBranch: "develop",
          scmProjectPath: "acme/core-api",
          lastScan: passScan,
        }),
        makeProject({
          id: "project-2",
          slug: "billing",
          name: "Billing",
          defaultBranch: "main",
          scmProjectPath: null,
          lastScan: failScan,
        }),
        makeProject({
          id: "project-3",
          slug: "legacy",
          name: "Legacy",
          defaultBranch: "main",
          scmProjectPath: "acme/legacy",
          lastScan: null,
        }),
      ]),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderApp({ initialPath: "/projects", authenticated: true });

    const core = await screen.findByRole("article", { name: "Core API" });
    expect(screen.getByText("3 projets suivis")).toBeInTheDocument();
    expect(
      within(core).getByRole("link", { name: "Core API" }),
    ).toHaveAttribute("href", "/projects/core-api");
    expect(within(core).getByText("core-api")).toBeInTheDocument();
    expect(within(core).getByText("develop")).toBeInTheDocument();
    expect(within(core).getByText("acme/core-api")).toBeInTheDocument();
    expect(within(core).getByText("PASS")).toBeInTheDocument();
    expect(within(core).getByText("feature/clean")).toBeInTheDocument();
    expect(within(core).getByText("a1b2c3d")).toBeInTheDocument();
    expect(within(core).getByText("PR 42")).toBeInTheDocument();
    const createdAt = core.querySelector("time");
    expect(createdAt).toHaveAttribute("dateTime", "2026-12-29T18:23:00Z");
    expect(createdAt).not.toBeEmptyDOMElement();

    const coverage = within(core).getByRole("group", {
      name: "Couverture globale",
    });
    expect(coverage).toHaveTextContent("Couverture globale");
    expect(coverage).toHaveTextContent("85,5 %");
    expect(coverage).toHaveTextContent("855 / 1000 lignes");

    expect(
      within(core).queryByRole("group", { name: "Nouveau code" }),
    ).not.toBeInTheDocument();
    expect(
      within(core).queryByRole("group", { name: "Nouvelles issues" }),
    ).not.toBeInTheDocument();

    const issues = within(core).getByRole("group", { name: "Issues" });
    expect(within(issues).getByText("Erreurs")).toBeInTheDocument();
    expect(within(issues).getByText("2")).toBeInTheDocument();
    expect(within(issues).getByText("Avertissements")).toBeInTheDocument();
    expect(within(issues).getByText("3")).toBeInTheDocument();
    expect(within(issues).getByText("Notes")).toBeInTheDocument();
    expect(within(issues).getByText("4")).toBeInTheDocument();

    expect(
      within(core).getByRole("link", { name: "Voir le projet" }),
    ).toHaveAttribute("href", "/projects/core-api");
    expect(
      within(core).getByRole("link", { name: "Voir le dernier scan" }),
    ).toHaveAttribute("href", "/projects/core-api/scans/scan-1");

    const billing = screen.getByRole("article", { name: "Billing" });
    expect(within(billing).getByText("FAIL")).toBeInTheDocument();
    expect(within(billing).getByText("62 %")).toBeInTheDocument();
    expect(
      within(billing).queryByText("Chemin SCM"),
    ).not.toBeInTheDocument();
    expect(
      within(billing).queryByRole("group", { name: "Nouveau code" }),
    ).not.toBeInTheDocument();
    expect(
      within(billing).queryByRole("group", { name: "Nouvelles issues" }),
    ).not.toBeInTheDocument();
    expect(
      within(billing).getByRole("link", { name: "Voir le dernier scan" }),
    ).toHaveAttribute("href", "/projects/billing/scans/scan-2");

    const legacy = screen.getByRole("article", { name: "Legacy" });
    expect(within(legacy).getByText("Aucun scan")).toBeInTheDocument();
    expect(
      within(legacy).getByText(
        "Aucun scan n’a encore été ingéré pour ce projet.",
      ),
    ).toBeInTheDocument();
    expect(
      within(legacy).getByRole("link", { name: "Voir le projet" }),
    ).toHaveAttribute("href", "/projects/legacy");
    expect(
      within(legacy).queryByRole("link", { name: "Voir le dernier scan" }),
    ).not.toBeInTheDocument();
  });

  it("filters projects by name or slug and resets the filter", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse([
        makeProject({
          id: "project-1",
          slug: "core-api",
          name: "Core API",
        }),
        makeProject({
          id: "project-2",
          slug: "billing",
          name: "Billing",
        }),
        makeProject({
          id: "project-3",
          slug: "legacy-core",
          name: "Ancien service",
        }),
      ]),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderApp({ initialPath: "/projects", authenticated: true });
    await screen.findByRole("article", { name: "Core API" });

    const input = screen.getByLabelText("Filtrer par nom ou slug");
    expect(screen.getByText("3 projets suivis")).toBeInTheDocument();

    fireEvent.change(input, { target: { value: "BILLING" } });
    expect(
      screen.getByRole("article", { name: "Billing" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("article", { name: "Core API" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("1 projet affiché sur 3")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Effacer" }));
    expect(input).toHaveValue("");
    expect(screen.getAllByRole("article")).toHaveLength(3);
    expect(screen.getByText("3 projets suivis")).toBeInTheDocument();

    fireEvent.change(input, { target: { value: "LEGACY" } });
    expect(
      screen.getByRole("article", { name: "Ancien service" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("article", { name: "Core API" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("1 projet affiché sur 3")).toBeInTheDocument();

    fireEvent.change(input, { target: { value: "zzz" } });
    expect(screen.queryAllByRole("article")).toHaveLength(0);
    expect(screen.getByText("0 projets affichés sur 3")).toBeInTheDocument();
    expect(
      screen.getByText("Aucun projet ne correspond à « zzz »."),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Effacer le filtre" }),
    );
    expect(input).toHaveValue("");
    expect(screen.getAllByRole("article")).toHaveLength(3);
  });

  it("sorts projects by name, coverage and error count", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse([
        makeProject({
          id: "project-zeta",
          slug: "zeta",
          name: "Zeta",
          lastScan: makeScan({
            coveragePercent: 70,
            issueCounts: { error: 1, warning: 0, note: 0 },
          }),
        }),
        makeProject({
          id: "project-alpha",
          slug: "alpha",
          name: "Alpha",
          lastScan: makeScan({
            coveragePercent: 90,
            issueCounts: { error: 3, warning: 0, note: 0 },
          }),
        }),
        makeProject({
          id: "project-beta",
          slug: "beta",
          name: "Beta",
          lastScan: null,
        }),
        makeProject({
          id: "project-gamma",
          slug: "gamma",
          name: "Gamma",
          lastScan: makeScan({
            coveragePercent: 90,
            issueCounts: { error: 0, warning: 0, note: 0 },
          }),
        }),
      ]),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderApp({ initialPath: "/projects", authenticated: true });
    await screen.findByRole("article", { name: "Alpha" });

    const names = () =>
      screen
        .getAllByRole("article")
        .map(
          (article) =>
            within(article).getByRole("heading", { level: 2 }).textContent,
        );

    const sort = screen.getByLabelText("Trier les projets");
    expect(sort).toHaveValue("name");
    expect(names()).toEqual(["Alpha", "Beta", "Gamma", "Zeta"]);

    fireEvent.change(sort, { target: { value: "coverage" } });
    expect(names()).toEqual(["Alpha", "Gamma", "Zeta", "Beta"]);

    fireEvent.change(sort, { target: { value: "errors" } });
    expect(names()).toEqual(["Gamma", "Zeta", "Alpha", "Beta"]);

    fireEvent.change(sort, { target: { value: "name" } });
    expect(names()).toEqual(["Alpha", "Beta", "Gamma", "Zeta"]);
  });

  it("renders an empty state with a refresh action", async () => {
    const fetchMock = vi.fn(async () => jsonResponse([]));
    vi.stubGlobal("fetch", fetchMock);

    renderApp({ initialPath: "/projects", authenticated: true });

    expect(
      await screen.findByText("Aucun projet analysé pour le moment."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Actualiser" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("list", { name: "Liste des projets" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText("Filtrer par nom ou slug"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText("Trier les projets"),
    ).not.toBeInTheDocument();
  });

  it("shows an error state and retries the project request", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        apiErrorResponse(500, "internal_error", "database unavailable"),
      )
      .mockResolvedValueOnce(jsonResponse([makeProject()]));
    vi.stubGlobal("fetch", fetchMock);

    renderApp({ initialPath: "/projects", authenticated: true });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Impossible de charger les projets (HTTP 500).",
    );
    fireEvent.click(within(alert).getByRole("button", { name: "Réessayer" }));

    expect(
      await screen.findByRole("link", { name: "Core API" }),
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("keeps the session and explains a disabled admin API", async () => {
    const fetchMock = vi.fn(async () =>
      apiErrorResponse(503, "service_unavailable", "admin API is disabled"),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderApp({ initialPath: "/projects", authenticated: true });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "L’API d’administration est désactivée",
    );
    expect(readSessionAuthorization()).toBe(TEST_AUTHORIZATION);
  });

  it("refreshes the project list on demand", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(jsonResponse([makeProject()]));
    vi.stubGlobal("fetch", fetchMock);

    renderApp({ initialPath: "/projects", authenticated: true });
    await screen.findByText("Aucun projet analysé pour le moment.");

    fireEvent.click(screen.getByRole("button", { name: "Actualiser" }));

    expect(
      await screen.findByRole("link", { name: "Core API" }),
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
