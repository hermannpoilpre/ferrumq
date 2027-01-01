import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { readSessionAuthorization } from "../auth/basic";
import {
  apiErrorResponse,
  jsonResponse,
  makeFileCoverage,
  makeProjectDetail,
  makeScanDetail,
  makeScanIssue,
  makeSourceResponse,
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
        if (isProjectUrl(url)) {
          return jsonResponse(makeProjectDetail());
        }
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

function isScanUrl(url: URL): boolean {
  return url.pathname === "/api/v1/scans/scan-42";
}

function isSourceUrl(url: URL): boolean {
  return url.pathname === "/api/v1/source";
}

function isProjectUrl(url: URL): boolean {
  return url.pathname === "/api/v1/projects/core-api";
}

function scanFixture(overrides: Parameters<typeof makeScanDetail>[0] = {}) {
  return makeScanDetail({
    id: "scan-42",
    branch: "feature/clean",
    commitSha: "abcdef1234567890",
    status: "FAIL",
    hasDiff: true,
    issues: [makeScanIssue()],
    fileCoverages: [
      makeFileCoverage({
        uncoveredLines: [12, 18],
        newUncoveredLines: [16],
      }),
    ],
    ...overrides,
  });
}

function renderFindingPage(path: string) {
  return renderApp({ initialPath: path, authenticated: true });
}

function breadcrumbScope() {
  return within(
    screen.getByRole("navigation", { name: "Fil d’Ariane" }),
  );
}

describe("ScanFindingDetailPage", () => {
  it("affiche le détail d’un problème, le code source, le blame et la ligne surlignée", async () => {
    let resolveScan: (response: Response) => void = () => undefined;
    const scanPromise = new Promise<Response>((resolve) => {
      resolveScan = resolve;
    });
    let resolveSource: (response: Response) => void = () => undefined;
    const sourcePromise = new Promise<Response>((resolve) => {
      resolveSource = resolve;
    });
    const sourceRequests: URL[] = [];
    stubFetch((url) => {
      if (isScanUrl(url)) {
        return scanPromise;
      }
      if (isSourceUrl(url)) {
        sourceRequests.push(url);
        return sourcePromise;
      }
    });

    renderFindingPage("/projects/core-api/scans/scan-42/issues/issue-1");

    expect(
      screen.getByRole("status", { name: "Chargement du détail" }),
    ).toHaveTextContent("Chargement du détail…");
    resolveScan(jsonResponse(scanFixture()));

    const heading = await screen.findByRole("heading", {
      level: 1,
      name: "src/lib.rs",
    });
    const summary = within(heading.closest("header") as HTMLElement);
    expect(summary.getByText("Détail du problème")).toBeInTheDocument();
    expect(summary.getByText("Avertissement")).toBeInTheDocument();
    expect(summary.getByText("Nouveau code")).toBeInTheDocument();
    expect(
      summary.getByText("clippy · clippy::unwrap_used · ligne 12"),
    ).toBeInTheDocument();
    expect(
      summary.getByText("Évitez unwrap() dans le code de production."),
    ).toBeInTheDocument();

    const breadcrumb = breadcrumbScope();
    expect(
      breadcrumb.getByRole("link", { name: "Projets" }),
    ).toHaveAttribute("href", "/projects");
    expect(
      await breadcrumb.findByRole("link", { name: "Core API" }),
    ).toHaveAttribute("href", "/projects/core-api");
    expect(
      breadcrumb.getByRole("link", { name: /Scan feature\/clean/ }),
    ).toHaveAttribute("href", "/projects/core-api/scans/scan-42");
    expect(
      breadcrumb.getByRole("link", { name: "Problèmes détectés" }),
    ).toHaveAttribute(
      "href",
      "/projects/core-api/scans/scan-42?tab=issues",
    );
    expect(breadcrumb.getByText("Détail du problème")).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(breadcrumb.getByText("Détail du problème")).toHaveAttribute(
      "title",
      "src/lib.rs",
    );

    expect(
      screen.getByRole("status", { name: "Chargement du code source" }),
    ).toHaveTextContent("Chargement du code source…");
    expect(sourceRequests[0]?.searchParams.get("scanId")).toBe("scan-42");
    expect(sourceRequests[0]?.searchParams.get("filePath")).toBe("src/lib.rs");

    resolveSource(jsonResponse(makeSourceResponse()));
    const codeList = await screen.findByRole("list", { name: "Code source" });
    expect(within(codeList).getByText("fn main() {")).toBeInTheDocument();
    expect(within(codeList).getByText("Ada Lovelace")).toBeInTheDocument();
    expect(within(codeList).getByText("a1b2c3d")).toBeInTheDocument();
    expect(
      within(codeList).getByTitle("Ligne concernée par le problème"),
    ).toHaveTextContent(/12/);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("affiche le fil d’Ariane complet du détail d’un problème en conservant le scope diff", async () => {
    stubFetch((url) => {
      if (isScanUrl(url)) {
        return jsonResponse(scanFixture());
      }
      if (isSourceUrl(url)) {
        return jsonResponse(makeSourceResponse());
      }
    });

    renderFindingPage(
      "/projects/core-api/scans/scan-42/issues/issue-1?scope=diff",
    );

    await screen.findByRole("heading", { level: 1, name: "src/lib.rs" });
    const breadcrumb = breadcrumbScope();
    expect(
      breadcrumb.getByRole("link", { name: "Projets" }),
    ).toHaveAttribute("href", "/projects");
    expect(
      await breadcrumb.findByRole("link", { name: "Core API" }),
    ).toHaveAttribute("href", "/projects/core-api");
    const scanLink = breadcrumb.getByRole("link", {
      name: /Scan feature\/clean · abcdef1/,
    });
    expect(scanLink).toHaveAttribute(
      "href",
      "/projects/core-api/scans/scan-42?scope=diff",
    );
    expect(scanLink).toHaveAttribute("title", "abcdef1234567890");
    expect(
      breadcrumb.getByRole("link", { name: "Problèmes détectés" }),
    ).toHaveAttribute(
      "href",
      "/projects/core-api/scans/scan-42?scope=diff&tab=issues",
    );
    const currentItem = breadcrumb.getByText("Détail du problème");
    expect(currentItem).toHaveAttribute("aria-current", "page");
    expect(currentItem).toHaveAttribute("title", "src/lib.rs");
  });

  it("affiche le détail de couverture dans le périmètre du diff et conserve le scope dans le fil d’Ariane", async () => {
    stubFetch((url) => {
      if (isScanUrl(url)) {
        return jsonResponse(scanFixture());
      }
      if (isSourceUrl(url)) {
        return jsonResponse(makeSourceResponse());
      }
    });

    renderFindingPage(
      "/projects/core-api/scans/scan-42/coverage/coverage-1?scope=diff",
    );

    const heading = await screen.findByRole("heading", {
      level: 1,
      name: "src/lib.rs",
    });
    const summary = within(heading.closest("header") as HTMLElement);
    expect(summary.getByText("Détail de couverture")).toBeInTheDocument();
    expect(summary.getByText("Nouveau code")).toBeInTheDocument();
    expect(summary.getByText("Couverture 90 %")).toBeInTheDocument();
    expect(summary.getByText("1 ligne non couverte")).toBeInTheDocument();
    expect(
      summary.getByText("18 / 20 lignes du nouveau code couvertes"),
    ).toBeInTheDocument();
    expect(
      summary.getByText("Lignes non couvertes du diff : 16"),
    ).toBeInTheDocument();

    const breadcrumb = breadcrumbScope();
    expect(
      breadcrumb.getByRole("link", { name: "Projets" }),
    ).toHaveAttribute("href", "/projects");
    expect(
      await breadcrumb.findByRole("link", { name: "Core API" }),
    ).toHaveAttribute("href", "/projects/core-api");
    expect(
      breadcrumb.getByRole("link", { name: /Scan feature\/clean/ }),
    ).toHaveAttribute(
      "href",
      "/projects/core-api/scans/scan-42?scope=diff",
    );
    expect(
      breadcrumb.getByRole("link", { name: "Couverture de code" }),
    ).toHaveAttribute(
      "href",
      "/projects/core-api/scans/scan-42?scope=diff&tab=coverage",
    );
    expect(breadcrumb.getByText("Détail du fichier")).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(breadcrumb.getByText("Détail du fichier")).toHaveAttribute(
      "title",
      "src/lib.rs",
    );

    const codeList = await screen.findByRole("list", { name: "Code source" });
    const diffHighlights = within(codeList).getAllByTitle(
      "Ligne non couverte du nouveau code",
    );
    expect(diffHighlights).toHaveLength(1);
    expect(diffHighlights[0]).toHaveTextContent(/16/);
  });

  it("affiche le fil d’Ariane complet du détail d’une couverture", async () => {
    stubFetch((url) => {
      if (isScanUrl(url)) {
        return jsonResponse(scanFixture());
      }
      if (isSourceUrl(url)) {
        return jsonResponse(makeSourceResponse());
      }
    });

    renderFindingPage(
      "/projects/core-api/scans/scan-42/coverage/coverage-1",
    );

    await screen.findByRole("heading", { level: 1, name: "src/lib.rs" });
    const breadcrumb = breadcrumbScope();
    expect(
      breadcrumb.getByRole("link", { name: "Projets" }),
    ).toHaveAttribute("href", "/projects");
    expect(
      await breadcrumb.findByRole("link", { name: "Core API" }),
    ).toHaveAttribute("href", "/projects/core-api");
    const scanLink = breadcrumb.getByRole("link", {
      name: /Scan feature\/clean · abcdef1/,
    });
    expect(scanLink).toHaveAttribute(
      "href",
      "/projects/core-api/scans/scan-42",
    );
    expect(scanLink).toHaveAttribute("title", "abcdef1234567890");
    expect(
      breadcrumb.getByRole("link", { name: "Couverture de code" }),
    ).toHaveAttribute(
      "href",
      "/projects/core-api/scans/scan-42?tab=coverage",
    );
    const currentItem = breadcrumb.getByText("Détail du fichier");
    expect(currentItem).toHaveAttribute("aria-current", "page");
    expect(currentItem).toHaveAttribute("title", "src/lib.rs");
  });

  it("affiche la couverture globale et ignore le scope diff sans diff détecté", async () => {
    stubFetch((url) => {
      if (isScanUrl(url)) {
        return jsonResponse(scanFixture({ hasDiff: false }));
      }
      if (isSourceUrl(url)) {
        return jsonResponse(makeSourceResponse());
      }
    });

    renderFindingPage(
      "/projects/core-api/scans/scan-42/coverage/coverage-1?scope=diff",
    );

    const heading = await screen.findByRole("heading", {
      level: 1,
      name: "src/lib.rs",
    });
    const summary = within(heading.closest("header") as HTMLElement);
    expect(summary.getByText("Détail de couverture")).toBeInTheDocument();
    expect(summary.queryByText("Nouveau code")).not.toBeInTheDocument();
    expect(summary.getByText("Couverture 85 %")).toBeInTheDocument();
    expect(summary.getByText("2 lignes non couvertes")).toBeInTheDocument();
    expect(summary.getByText("85 / 100 lignes couvertes")).toBeInTheDocument();
    expect(
      summary.getByText("Lignes non couvertes : 12, 18"),
    ).toBeInTheDocument();

    const breadcrumb = breadcrumbScope();
    expect(
      await breadcrumb.findByRole("link", { name: "Core API" }),
    ).toHaveAttribute("href", "/projects/core-api");
    expect(
      breadcrumb.getByRole("link", { name: /Scan feature\/clean/ }),
    ).toHaveAttribute("href", "/projects/core-api/scans/scan-42");
    expect(
      breadcrumb.getByRole("link", { name: "Couverture de code" }),
    ).toHaveAttribute(
      "href",
      "/projects/core-api/scans/scan-42?tab=coverage",
    );

    const codeList = await screen.findByRole("list", { name: "Code source" });
    const globalHighlights = within(codeList).getAllByTitle(
      "Ligne non couverte",
    );
    expect(globalHighlights).toHaveLength(2);
    expect(globalHighlights[0]).toHaveTextContent(/12/);
    expect(globalHighlights[1]).toHaveTextContent(/18/);
  });

  it("affiche un état introuvable pour un problème inconnu et un lien de retour vers l’onglet", async () => {
    const sourceRequests: URL[] = [];
    stubFetch((url) => {
      if (isScanUrl(url)) {
        return jsonResponse(scanFixture());
      }
      if (isSourceUrl(url)) {
        sourceRequests.push(url);
        return jsonResponse(makeSourceResponse());
      }
    });

    renderFindingPage(
      "/projects/core-api/scans/scan-42/issues/missing?scope=diff",
    );

    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Problème introuvable",
      }),
    ).toBeInTheDocument();
    const breadcrumb = breadcrumbScope();
    expect(
      await breadcrumb.findByRole("link", { name: "Core API" }),
    ).toHaveAttribute("href", "/projects/core-api");
    expect(
      breadcrumb.getByRole("link", { name: "Problèmes détectés" }),
    ).toHaveAttribute(
      "href",
      "/projects/core-api/scans/scan-42?scope=diff&tab=issues",
    );
    expect(breadcrumb.getByText("Problème introuvable")).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      screen.getByRole("link", { name: "Retour aux problèmes détectés" }),
    ).toHaveAttribute(
      "href",
      "/projects/core-api/scans/scan-42?scope=diff&tab=issues",
    );
    expect(sourceRequests).toHaveLength(0);
  });

  it("affiche un état introuvable pour un fichier de couverture inconnu", async () => {
    const sourceRequests: URL[] = [];
    stubFetch((url) => {
      if (isScanUrl(url)) {
        return jsonResponse(scanFixture());
      }
      if (isSourceUrl(url)) {
        sourceRequests.push(url);
        return jsonResponse(makeSourceResponse());
      }
    });

    renderFindingPage(
      "/projects/core-api/scans/scan-42/coverage/missing?scope=diff",
    );

    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Fichier introuvable",
      }),
    ).toBeInTheDocument();
    const breadcrumb = breadcrumbScope();
    expect(
      await breadcrumb.findByRole("link", { name: "Core API" }),
    ).toHaveAttribute("href", "/projects/core-api");
    expect(
      breadcrumb.getByRole("link", { name: "Couverture de code" }),
    ).toHaveAttribute(
      "href",
      "/projects/core-api/scans/scan-42?scope=diff&tab=coverage",
    );
    expect(breadcrumb.getByText("Fichier introuvable")).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      screen.getByRole("link", { name: "Retour à la couverture de code" }),
    ).toHaveAttribute(
      "href",
      "/projects/core-api/scans/scan-42?scope=diff&tab=coverage",
    );
    expect(sourceRequests).toHaveLength(0);
  });

  it("affiche l’erreur du fournisseur de code source et permet de réessayer", async () => {
    let sourceCalls = 0;
    stubFetch((url) => {
      if (isScanUrl(url)) {
        return jsonResponse(scanFixture());
      }
      if (isSourceUrl(url)) {
        sourceCalls += 1;
        if (sourceCalls === 1) {
          return apiErrorResponse(
            503,
            "service_unavailable",
            "SCM source provider is not configured",
          );
        }
        return jsonResponse(makeSourceResponse());
      }
    });

    renderFindingPage("/projects/core-api/scans/scan-42/issues/issue-1");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "La récupération du code source n’est pas disponible : aucune forge SCM n’est configurée sur le serveur.",
    );
    const sourceSection = screen.getByRole("region", {
      name: "Code source",
    });
    fireEvent.click(
      within(sourceSection).getByRole("button", { name: "Réessayer" }),
    );

    expect(
      await within(sourceSection).findByRole("list", { name: "Code source" }),
    ).toBeInTheDocument();
    expect(sourceCalls).toBe(2);
  });

  it("déconnecte lorsque le chargement du code source renvoie 401", async () => {
    stubFetch((url) => {
      if (isScanUrl(url)) {
        return jsonResponse(scanFixture());
      }
      if (isSourceUrl(url)) {
        return apiErrorResponse(
          401,
          "unauthorized",
          "invalid admin credentials",
        );
      }
    });

    renderFindingPage("/projects/core-api/scans/scan-42/issues/issue-1");

    expect(
      await screen.findByRole("heading", { level: 1, name: "Connexion" }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(readSessionAuthorization()).toBeNull();
    });
  });

  it("affiche un état introuvable pour un scan inconnu", async () => {
    const sourceRequests: URL[] = [];
    stubFetch((url) => {
      if (isScanUrl(url)) {
        return apiErrorResponse(404, "not_found", "scan not found");
      }
      if (isSourceUrl(url)) {
        sourceRequests.push(url);
        return jsonResponse(makeSourceResponse());
      }
    });

    renderFindingPage("/projects/core-api/scans/scan-42/issues/issue-1");

    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Scan introuvable",
      }),
    ).toBeInTheDocument();
    const breadcrumb = breadcrumbScope();
    expect(
      breadcrumb.getByRole("link", { name: "Projets" }),
    ).toHaveAttribute("href", "/projects");
    expect(
      await breadcrumb.findByRole("link", { name: "Core API" }),
    ).toHaveAttribute("href", "/projects/core-api");
    expect(breadcrumb.getByText("Scan introuvable")).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(sourceRequests).toHaveLength(0);
  });

  it("affiche une erreur de chargement du scan et relance la requête", async () => {
    let scanCalls = 0;
    stubFetch((url) => {
      if (isScanUrl(url)) {
        scanCalls += 1;
        if (scanCalls === 1) {
          return apiErrorResponse(500, "internal_error", "boom");
        }
        return jsonResponse(scanFixture());
      }
      if (isSourceUrl(url)) {
        return jsonResponse(makeSourceResponse());
      }
    });

    renderFindingPage("/projects/core-api/scans/scan-42/issues/issue-1");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Impossible de charger le rapport de scan (HTTP 500).",
    );
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));

    expect(
      await screen.findByRole("heading", { level: 1, name: "src/lib.rs" }),
    ).toBeInTheDocument();
    expect(scanCalls).toBe(2);
  });

  it("déconnecte lorsque le chargement du scan renvoie 401", async () => {
    stubFetch((url) => {
      if (isScanUrl(url)) {
        return apiErrorResponse(
          401,
          "unauthorized",
          "invalid admin credentials",
        );
      }
    });

    renderFindingPage("/projects/core-api/scans/scan-42/issues/issue-1");

    expect(
      await screen.findByRole("heading", { level: 1, name: "Connexion" }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(readSessionAuthorization()).toBeNull();
    });
  });
});
