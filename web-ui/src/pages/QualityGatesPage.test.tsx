import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { QualityGate, QualityGatePayload } from "../api/types";
import { readSessionAuthorization } from "../auth/basic";
import {
  apiErrorResponse,
  jsonResponse,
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

function isGatesUrl(url: URL): boolean {
  return url.pathname === "/api/v1/admin/quality-gates";
}

function defaultGate(): QualityGate {
  return makeQualityGate({
    id: "gate-1",
    name: "FerrumQ Way (Défaut)",
    isDefault: true,
    projectCount: 1,
  });
}

function attachedGate(): QualityGate {
  return makeQualityGate({
    id: "gate-2",
    name: "Équipe",
    isDefault: false,
    minNewCoverage: 85,
    maxNewErrors: 2,
    maxNewWarnings: 5,
    minCoverage: 70,
    maxErrors: 1,
    maxWarnings: 10,
    projectCount: 2,
  });
}

function freeGate(): QualityGate {
  return makeQualityGate({
    id: "gate-3",
    name: "Bac à sable",
    isDefault: false,
    minNewCoverage: null,
    maxNewErrors: null,
    maxNewWarnings: null,
    minCoverage: null,
    maxErrors: null,
    maxWarnings: null,
    projectCount: 0,
  });
}

describe("QualityGatesPage", () => {
  it("shows a loading state then renders gates, thresholds and blocked deletions", async () => {
    let resolveGates: (response: Response) => void = () => undefined;
    const gatesPromise = new Promise<Response>((resolve) => {
      resolveGates = resolve;
    });
    stubFetch((url, method) => {
      if (isGatesUrl(url) && method === "GET") {
        return gatesPromise;
      }
    });

    renderApp({ initialPath: "/quality-gates", authenticated: true });

    expect(
      screen.getByRole("status", { name: "Chargement des Quality Gates" }),
    ).toHaveTextContent("Chargement des Quality Gates…");
    resolveGates(jsonResponse([defaultGate(), attachedGate(), freeGate()]));

    const list = await screen.findByRole("list", { name: "Quality Gates" });
    expect(within(list).getAllByRole("article")).toHaveLength(3);

    const defaultArticle = within(list).getByRole("article", {
      name: "Quality Gate FerrumQ Way (Défaut)",
    });
    expect(
      within(defaultArticle).getByRole("heading", {
        level: 2,
        name: "FerrumQ Way (Défaut)",
      }),
    ).toBeInTheDocument();
    expect(within(defaultArticle).getByText("Par défaut")).toBeInTheDocument();
    expect(within(defaultArticle).getByText("1 projet rattaché")).toBeInTheDocument();
    const defaultThresholds = within(defaultArticle).getByRole("list", {
      name: "Seuils de FerrumQ Way (Défaut)",
    });
    expect(defaultThresholds).toHaveTextContent(
      "Couverture du nouveau code ≥ 80 %",
    );
    expect(defaultThresholds).toHaveTextContent(
      "Erreurs sur le nouveau code ≤ 0",
    );
    expect(defaultThresholds).toHaveTextContent("Couverture globale ≥ 75 %");
    expect(defaultThresholds).toHaveTextContent("Erreurs ≤ 0");
    expect(
      within(defaultArticle).getByRole("button", { name: "Supprimer" }),
    ).toBeDisabled();
    expect(
      within(defaultArticle).getByText(
        "La Quality Gate par défaut ne peut pas être supprimée.",
      ),
    ).toBeInTheDocument();

    const attachedArticle = within(list).getByRole("article", {
      name: "Quality Gate Équipe",
    });
    expect(within(attachedArticle).getByText("2 projets rattachés")).toBeInTheDocument();
    expect(
      within(attachedArticle).getByText(
        "Suppression impossible : 2 projets sont rattachés à cette Quality Gate.",
      ),
    ).toBeInTheDocument();
    expect(
      within(attachedArticle).getByRole("button", { name: "Supprimer" }),
    ).toBeDisabled();

    const freeArticle = within(list).getByRole("article", {
      name: "Quality Gate Bac à sable",
    });
    expect(within(freeArticle).getByText("Aucun projet rattaché")).toBeInTheDocument();
    expect(within(freeArticle).getByText("Aucun seuil configuré.")).toBeInTheDocument();
    expect(
      within(freeArticle).getByRole("button", { name: "Supprimer" }),
    ).toBeEnabled();
  });

  it("renders an empty state when no gate is configured", async () => {
    stubFetch((url, method) => {
      if (isGatesUrl(url) && method === "GET") {
        return jsonResponse([]);
      }
    });

    renderApp({ initialPath: "/quality-gates", authenticated: true });

    expect(await screen.findByText("Aucune Quality Gate")).toBeInTheDocument();
    expect(
      screen.getByText("Aucune Quality Gate n’est configurée."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("list", { name: "Quality Gates" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Nouvelle Quality Gate" }),
    ).toBeEnabled();
  });

  it("renders singular attachment warnings and a blocked default gate without projects", async () => {
    const defaultWithoutProjects = makeQualityGate({
      id: "gate-default-empty",
      name: "Défaut",
      isDefault: true,
      projectCount: 0,
    });
    const singleton = makeQualityGate({
      id: "gate-singleton",
      name: "Équipe",
      isDefault: false,
      minNewCoverage: 90,
      maxNewErrors: null,
      maxNewWarnings: null,
      minCoverage: null,
      maxErrors: null,
      maxWarnings: null,
      projectCount: 1,
    });
    stubFetch((url, method) => {
      if (isGatesUrl(url) && method === "GET") {
        return jsonResponse([defaultWithoutProjects, singleton]);
      }
    });

    renderApp({ initialPath: "/quality-gates", authenticated: true });
    const list = await screen.findByRole("list", { name: "Quality Gates" });

    const defaultArticle = within(list).getByRole("article", {
      name: "Quality Gate Défaut",
    });
    expect(within(defaultArticle).getByText("Aucun projet rattaché")).toBeInTheDocument();
    expect(
      within(defaultArticle).getByText(
        "La Quality Gate par défaut ne peut pas être supprimée.",
      ),
    ).toBeInTheDocument();
    expect(
      within(defaultArticle).getByRole("button", { name: "Supprimer" }),
    ).toBeDisabled();

    const singletonArticle = within(list).getByRole("article", {
      name: "Quality Gate Équipe",
    });
    expect(within(singletonArticle).getByText("1 projet rattaché")).toBeInTheDocument();
    expect(
      within(singletonArticle).getByText(
        "Suppression impossible : 1 projet est rattaché à cette Quality Gate.",
      ),
    ).toBeInTheDocument();
    expect(
      within(singletonArticle).getByRole("button", { name: "Supprimer" }),
    ).toBeDisabled();
    expect(
      within(singletonArticle).queryByText("Par défaut"),
    ).not.toBeInTheDocument();
  });

  it("opens and cancels the creation form without sending a mutation", async () => {
    let postCalls = 0;
    stubFetch((url, method) => {
      if (isGatesUrl(url) && method === "GET") {
        return jsonResponse([defaultGate()]);
      }
      if (isGatesUrl(url) && method === "POST") {
        postCalls += 1;
        return jsonResponse(defaultGate(), 201);
      }
    });

    renderApp({ initialPath: "/quality-gates", authenticated: true });
    await screen.findByRole("list", { name: "Quality Gates" });
    fireEvent.click(
      screen.getByRole("button", { name: "Nouvelle Quality Gate" }),
    );

    expect(
      screen.getByRole("heading", { level: 2, name: "Nouvelle Quality Gate" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Nom")).toHaveValue("");
    expect(
      screen.queryByRole("button", { name: "Nouvelle Quality Gate" }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Annuler" }));

    expect(
      screen.queryByRole("heading", { level: 2, name: "Nouvelle Quality Gate" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Nouvelle Quality Gate" }),
    ).toBeEnabled();
    expect(postCalls).toBe(0);
  });

  it("shows the saving state while creating a gate", async () => {
    let resolveCreate: (response: Response) => void = () => undefined;
    const createPromise = new Promise<Response>((resolve) => {
      resolveCreate = resolve;
    });
    const created = makeQualityGate({
      id: "gate-created",
      name: "Strict",
      isDefault: false,
      minNewCoverage: null,
      maxNewErrors: null,
      maxNewWarnings: null,
      minCoverage: null,
      maxErrors: null,
      maxWarnings: null,
      projectCount: 0,
    });
    stubFetch((url, method) => {
      if (isGatesUrl(url) && method === "GET") {
        return jsonResponse([defaultGate()]);
      }
      if (isGatesUrl(url) && method === "POST") {
        return createPromise;
      }
    });

    renderApp({ initialPath: "/quality-gates", authenticated: true });
    await screen.findByRole("list", { name: "Quality Gates" });
    fireEvent.click(
      screen.getByRole("button", { name: "Nouvelle Quality Gate" }),
    );
    fireEvent.change(screen.getByLabelText("Nom"), {
      target: { value: "Strict" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Créer la Quality Gate" }),
    );

    const savingButton = await screen.findByRole("button", {
      name: "Enregistrement en cours…",
    });
    expect(savingButton).toBeDisabled();
    expect(screen.getByLabelText("Nom")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Annuler" })).toBeDisabled();

    resolveCreate(jsonResponse(created, 201));
    expect(
      await screen.findByText("La Quality Gate « Strict » a été créée."),
    ).toBeInTheDocument();
  });

  it("logs out when saving a gate returns 401", async () => {
    stubFetch((url, method) => {
      if (isGatesUrl(url) && method === "GET") {
        return jsonResponse([defaultGate()]);
      }
      if (isGatesUrl(url) && method === "POST") {
        return apiErrorResponse(
          401,
          "unauthorized",
          "invalid admin credentials",
        );
      }
    });

    renderApp({ initialPath: "/quality-gates", authenticated: true });
    await screen.findByRole("list", { name: "Quality Gates" });
    fireEvent.click(
      screen.getByRole("button", { name: "Nouvelle Quality Gate" }),
    );
    fireEvent.change(screen.getByLabelText("Nom"), {
      target: { value: "Strict" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Créer la Quality Gate" }),
    );

    expect(
      await screen.findByRole("heading", { level: 1, name: "Connexion" }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(readSessionAuthorization()).toBeNull();
    });
  });

  it("logs out when deleting a gate returns 401", async () => {
    stubFetch((url, method) => {
      if (isGatesUrl(url) && method === "GET") {
        return jsonResponse([defaultGate(), freeGate()]);
      }
      if (
        url.pathname === "/api/v1/admin/quality-gates/gate-3" &&
        method === "DELETE"
      ) {
        return apiErrorResponse(
          401,
          "unauthorized",
          "invalid admin credentials",
        );
      }
    });

    renderApp({ initialPath: "/quality-gates", authenticated: true });
    const list = await screen.findByRole("list", { name: "Quality Gates" });
    const freeArticle = within(list).getByRole("article", {
      name: "Quality Gate Bac à sable",
    });
    fireEvent.click(
      within(freeArticle).getByRole("button", { name: "Supprimer" }),
    );
    fireEvent.click(
      within(freeArticle).getByRole("button", {
        name: "Supprimer définitivement",
      }),
    );

    expect(
      await screen.findByRole("heading", { level: 1, name: "Connexion" }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(readSessionAuthorization()).toBeNull();
    });
  });

  it("creates a gate with trimmed values, parsed thresholds and empty thresholds as null", async () => {
    let gates = [defaultGate()];
    let createdPayload: QualityGatePayload | null = null;
    let getCalls = 0;
    stubFetch((url, method, init) => {
      if (isGatesUrl(url) && method === "GET") {
        getCalls += 1;
        return jsonResponse(gates);
      }
      if (isGatesUrl(url) && method === "POST") {
        const payload = JSON.parse(
          String(init?.body ?? "{}"),
        ) as QualityGatePayload;
        createdPayload = payload;
        const created = makeQualityGate({
          id: "gate-created",
          name: payload.name,
          isDefault: payload.isDefault,
          minNewCoverage: payload.minNewCoverage ?? null,
          maxNewErrors: payload.maxNewErrors ?? null,
          maxNewWarnings: payload.maxNewWarnings ?? null,
          minCoverage: payload.minCoverage ?? null,
          maxErrors: payload.maxErrors ?? null,
          maxWarnings: payload.maxWarnings ?? null,
          projectCount: 0,
        });
        gates = [...gates, created];
        return jsonResponse(created, 201);
      }
    });

    renderApp({ initialPath: "/quality-gates", authenticated: true });
    await screen.findByRole("list", { name: "Quality Gates" });
    fireEvent.click(
      screen.getByRole("button", { name: "Nouvelle Quality Gate" }),
    );

    expect(
      screen.getByRole("heading", { level: 2, name: "Nouvelle Quality Gate" }),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Nom"), {
      target: { value: "  Strict  " },
    });
    fireEvent.change(screen.getByLabelText("Couverture du nouveau code (%)"), {
      target: { value: "85" },
    });
    fireEvent.change(screen.getByLabelText("Erreurs sur le nouveau code"), {
      target: { value: "2" },
    });
    fireEvent.change(screen.getByLabelText("Couverture globale (%)"), {
      target: { value: "75.5" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Créer la Quality Gate" }),
    );

    expect(
      await screen.findByText("La Quality Gate « Strict » a été créée."),
    ).toBeInTheDocument();
    expect(createdPayload).toEqual({
      name: "Strict",
      isDefault: false,
      minNewCoverage: 85,
      maxNewErrors: 2,
      maxNewWarnings: null,
      minCoverage: 75.5,
      maxErrors: null,
      maxWarnings: null,
    });
    await waitFor(() => {
      const list = screen.getByRole("list", { name: "Quality Gates" });
      expect(
        within(list).getByRole("article", { name: "Quality Gate Strict" }),
      ).toBeInTheDocument();
    });
    expect(getCalls).toBeGreaterThanOrEqual(2);
  });

  it("validates the form before sending an invalid mutation", async () => {
    let postCalls = 0;
    stubFetch((url, method) => {
      if (isGatesUrl(url) && method === "GET") {
        return jsonResponse([defaultGate()]);
      }
      if (isGatesUrl(url) && method === "POST") {
        postCalls += 1;
        return jsonResponse(defaultGate(), 201);
      }
    });

    renderApp({ initialPath: "/quality-gates", authenticated: true });
    await screen.findByRole("list", { name: "Quality Gates" });
    fireEvent.click(
      screen.getByRole("button", { name: "Nouvelle Quality Gate" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Créer la Quality Gate" }),
    );

    expect(
      await screen.findByText("Le nom est obligatoire."),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Nom"), {
      target: { value: "Strict" },
    });
    fireEvent.change(screen.getByLabelText("Couverture globale (%)"), {
      target: { value: "150" },
    });
    fireEvent.change(screen.getByLabelText("Erreurs"), {
      target: { value: "1.5" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Créer la Quality Gate" }),
    );

    expect(
      await screen.findByText(
        "La couverture doit être un nombre entre 0 et 100.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Le nombre doit être un entier supérieur ou égal à 0.",
      ),
    ).toBeInTheDocument();
    expect(postCalls).toBe(0);
  });

  it("edits a gate, promotes it as default and reloads the list", async () => {
    let gates = [defaultGate(), attachedGate()];
    let updatedPayload: QualityGatePayload | null = null;
    stubFetch((url, method, init) => {
      if (isGatesUrl(url) && method === "GET") {
        return jsonResponse(gates);
      }
      if (
        url.pathname === "/api/v1/admin/quality-gates/gate-2" &&
        method === "PUT"
      ) {
        const payload = JSON.parse(
          String(init?.body ?? "{}"),
        ) as QualityGatePayload;
        updatedPayload = payload;
        const updated = makeQualityGate({
          id: "gate-2",
          name: payload.name,
          isDefault: payload.isDefault,
          minNewCoverage: payload.minNewCoverage ?? null,
          maxNewErrors: payload.maxNewErrors ?? null,
          maxNewWarnings: payload.maxNewWarnings ?? null,
          minCoverage: payload.minCoverage ?? null,
          maxErrors: payload.maxErrors ?? null,
          maxWarnings: payload.maxWarnings ?? null,
          projectCount: 2,
        });
        gates = [
          { ...defaultGate(), isDefault: payload.isDefault ? false : true },
          updated,
        ];
        return jsonResponse(updated);
      }
    });

    renderApp({ initialPath: "/quality-gates", authenticated: true });
    const list = await screen.findByRole("list", { name: "Quality Gates" });
    const article = within(list).getByRole("article", {
      name: "Quality Gate Équipe",
    });
    fireEvent.click(within(article).getByRole("button", { name: "Modifier" }));

    expect(
      screen.getByRole("heading", { level: 2, name: "Modifier la Quality Gate" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Nom")).toHaveValue("Équipe");
    expect(screen.getByLabelText("Couverture du nouveau code (%)")).toHaveValue(
      85,
    );
    expect(screen.getByLabelText("Erreurs sur le nouveau code")).toHaveValue(2);
    expect(screen.getByLabelText("Avertissements sur le nouveau code")).toHaveValue(5);
    expect(screen.getByLabelText("Couverture globale (%)")).toHaveValue(70);
    expect(screen.getByLabelText("Erreurs")).toHaveValue(1);
    expect(screen.getByLabelText("Avertissements")).toHaveValue(10);

    fireEvent.change(screen.getByLabelText("Nom"), {
      target: { value: "  Équipe strict  " },
    });
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Quality Gate par défaut" }),
    );
    fireEvent.change(screen.getByLabelText("Avertissements"), {
      target: { value: "4" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Enregistrer les modifications" }),
    );

    expect(
      await screen.findByText("La Quality Gate « Équipe strict » a été modifiée."),
    ).toBeInTheDocument();
    expect(updatedPayload).toEqual({
      name: "Équipe strict",
      isDefault: true,
      minNewCoverage: 85,
      maxNewErrors: 2,
      maxNewWarnings: 5,
      minCoverage: 70,
      maxErrors: 1,
      maxWarnings: 4,
    });
    await waitFor(() => {
      const refreshed = screen.getByRole("list", { name: "Quality Gates" });
      const updatedArticle = within(refreshed).getByRole("article", {
        name: "Quality Gate Équipe strict",
      });
      expect(within(updatedArticle).getByText("Par défaut")).toBeInTheDocument();
    });
  });

  it("locks the default checkbox when editing the default gate", async () => {
    let updatedPayload: QualityGatePayload | null = null;
    stubFetch((url, method, init) => {
      if (isGatesUrl(url) && method === "GET") {
        return jsonResponse([defaultGate()]);
      }
      if (
        url.pathname === "/api/v1/admin/quality-gates/gate-1" &&
        method === "PUT"
      ) {
        updatedPayload = JSON.parse(
          String(init?.body ?? "{}"),
        ) as QualityGatePayload;
        return jsonResponse(defaultGate());
      }
    });

    renderApp({ initialPath: "/quality-gates", authenticated: true });
    const list = await screen.findByRole("list", { name: "Quality Gates" });
    const article = within(list).getByRole("article", {
      name: "Quality Gate FerrumQ Way (Défaut)",
    });
    fireEvent.click(within(article).getByRole("button", { name: "Modifier" }));

    const checkbox = screen.getByRole("checkbox", {
      name: "Quality Gate par défaut",
    });
    expect(checkbox).toBeChecked();
    expect(checkbox).toBeDisabled();
    expect(
      screen.getByText(/La Quality Gate par défaut ne peut pas être retirée/),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Enregistrer les modifications" }),
    );

    expect(
      await screen.findByText(
        "La Quality Gate « FerrumQ Way (Défaut) » a été modifiée.",
      ),
    ).toBeInTheDocument();
    expect((updatedPayload as QualityGatePayload | null)?.isDefault).toBe(true);
  });

  it("shows a conflict error when saving a gate fails", async () => {
    stubFetch((url, method) => {
      if (isGatesUrl(url) && method === "GET") {
        return jsonResponse([defaultGate()]);
      }
      if (isGatesUrl(url) && method === "POST") {
        return apiErrorResponse(409, "conflict", "name already exists");
      }
    });

    renderApp({ initialPath: "/quality-gates", authenticated: true });
    await screen.findByRole("list", { name: "Quality Gates" });
    fireEvent.click(
      screen.getByRole("button", { name: "Nouvelle Quality Gate" }),
    );
    fireEvent.change(screen.getByLabelText("Nom"), {
      target: { value: "Doublon" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Créer la Quality Gate" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Conflit : ce nom est déjà utilisé ou la Quality Gate par défaut ne peut pas être retirée.",
    );
    expect(
      screen.getByRole("heading", { level: 2, name: "Nouvelle Quality Gate" }),
    ).toBeInTheDocument();
  });

  it("deletes an unattached gate after confirmation and reloads the list", async () => {
    let gates = [defaultGate(), freeGate()];
    let deleteCalls = 0;
    let resolveDelete: (response: Response) => void = () => undefined;
    const deletePromise = new Promise<Response>((resolve) => {
      resolveDelete = resolve;
    });
    stubFetch((url, method) => {
      if (isGatesUrl(url) && method === "GET") {
        return jsonResponse(gates);
      }
      if (
        url.pathname === "/api/v1/admin/quality-gates/gate-3" &&
        method === "DELETE"
      ) {
        deleteCalls += 1;
        gates = gates.filter((gate) => gate.id !== "gate-3");
        return deletePromise;
      }
    });

    renderApp({ initialPath: "/quality-gates", authenticated: true });
    const list = await screen.findByRole("list", { name: "Quality Gates" });
    const article = within(list).getByRole("article", {
      name: "Quality Gate Bac à sable",
    });
    fireEvent.click(within(article).getByRole("button", { name: "Supprimer" }));

    expect(
      within(article).getByText(
        "Supprimer définitivement la Quality Gate « Bac à sable » ?",
      ),
    ).toBeInTheDocument();
    fireEvent.click(
      within(article).getByRole("button", {
        name: "Supprimer définitivement",
      }),
    );

    expect(
      await within(article).findByRole("button", {
        name: "Suppression en cours…",
      }),
    ).toBeDisabled();
    expect(
      within(article).getByRole("button", { name: "Annuler" }),
    ).toBeDisabled();
    expect(
      within(article).getByRole("button", { name: "Modifier" }),
    ).toBeDisabled();

    resolveDelete(noContentResponse());
    expect(
      await screen.findByText(
        "La Quality Gate « Bac à sable » a été supprimée.",
      ),
    ).toBeInTheDocument();
    expect(deleteCalls).toBe(1);
    await waitFor(() => {
      const refreshed = screen.getByRole("list", { name: "Quality Gates" });
      expect(
        within(refreshed).queryByRole("article", {
          name: "Quality Gate Bac à sable",
        }),
      ).not.toBeInTheDocument();
    });
  });

  it("shows a deletion conflict and lets the user cancel confirmation", async () => {
    stubFetch((url, method) => {
      if (isGatesUrl(url) && method === "GET") {
        return jsonResponse([defaultGate(), freeGate()]);
      }
      if (
        url.pathname === "/api/v1/admin/quality-gates/gate-3" &&
        method === "DELETE"
      ) {
        return apiErrorResponse(
          409,
          "conflict",
          "quality gate is attached to 1 project(s)",
        );
      }
    });

    renderApp({ initialPath: "/quality-gates", authenticated: true });
    const list = await screen.findByRole("list", { name: "Quality Gates" });
    const article = within(list).getByRole("article", {
      name: "Quality Gate Bac à sable",
    });
    fireEvent.click(within(article).getByRole("button", { name: "Supprimer" }));
    fireEvent.click(
      within(article).getByRole("button", {
        name: "Supprimer définitivement",
      }),
    );

    expect(await within(article).findByRole("alert")).toHaveTextContent(
      "Cette Quality Gate ne peut pas être supprimée : elle est par défaut ou rattachée à au moins un projet.",
    );
    expect(
      within(article).getByText(
        "Supprimer définitivement la Quality Gate « Bac à sable » ?",
      ),
    ).toBeInTheDocument();
    fireEvent.click(within(article).getByRole("button", { name: "Annuler" }));

    expect(
      within(article).queryByText(
        "Supprimer définitivement la Quality Gate « Bac à sable » ?",
      ),
    ).not.toBeInTheDocument();
    expect(article).toBeInTheDocument();
  });

  it("shows a load error and retries the gate list", async () => {
    let getCalls = 0;
    stubFetch((url, method) => {
      if (isGatesUrl(url) && method === "GET") {
        getCalls += 1;
        if (getCalls === 1) {
          return apiErrorResponse(500, "internal_error", "boom");
        }
        return jsonResponse([defaultGate()]);
      }
    });

    renderApp({ initialPath: "/quality-gates", authenticated: true });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Impossible de charger les Quality Gates (HTTP 500).",
    );
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));

    expect(
      await screen.findByRole("list", { name: "Quality Gates" }),
    ).toBeInTheDocument();
    expect(getCalls).toBe(2);
  });

  it("logs out when loading gates returns 401", async () => {
    stubFetch((url, method) => {
      if (isGatesUrl(url) && method === "GET") {
        return apiErrorResponse(
          401,
          "unauthorized",
          "invalid admin credentials",
        );
      }
    });

    renderApp({ initialPath: "/quality-gates", authenticated: true });

    expect(
      await screen.findByRole("heading", { level: 1, name: "Connexion" }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(readSessionAuthorization()).toBeNull();
    });
  });
});
