import { describe, expect, it } from "vitest";
import { ApiError } from "./client";
import { loginErrorMessage, projectsErrorMessage } from "./errors";

describe("loginErrorMessage", () => {
  it("explains invalid admin credentials", () => {
    expect(
      loginErrorMessage(
        new ApiError(401, "unauthorized", "invalid admin credentials"),
      ),
    ).toBe("Nom d’utilisateur ou mot de passe incorrect.");
  });

  it("explains when the admin API is disabled", () => {
    expect(
      loginErrorMessage(
        new ApiError(503, "service_unavailable", "admin API is disabled"),
      ),
    ).toContain("L’API d’administration est désactivée");
  });

  it("explains network failures", () => {
    expect(loginErrorMessage(new TypeError("fetch failed"))).toContain(
      "Impossible de joindre le serveur FerrumQ",
    );
  });

  it("falls back to a generic HTTP message", () => {
    expect(
      loginErrorMessage(new ApiError(500, "internal_error", "boom")),
    ).toBe("La connexion a échoué (HTTP 500). Réessayez dans quelques instants.");
  });
});

describe("projectsErrorMessage", () => {
  it("explains an expired session", () => {
    expect(
      projectsErrorMessage(
        new ApiError(401, "unauthorized", "invalid admin credentials"),
      ),
    ).toBe("Votre session a expiré. Reconnectez-vous.");
  });

  it("explains when the admin API is disabled", () => {
    expect(
      projectsErrorMessage(
        new ApiError(503, "service_unavailable", "admin API is disabled"),
      ),
    ).toContain("L’API d’administration est désactivée");
  });

  it("reports the HTTP status for project loading failures", () => {
    expect(
      projectsErrorMessage(new ApiError(500, "internal_error", "boom")),
    ).toBe("Impossible de charger les projets (HTTP 500).");
  });

  it("explains network failures", () => {
    expect(projectsErrorMessage(new TypeError("fetch failed"))).toContain(
      "Impossible de joindre le serveur FerrumQ",
    );
  });

  it("falls back to an unexpected error message", () => {
    expect(projectsErrorMessage(new Error("boom"))).toBe(
      "Une erreur inattendue est survenue pendant le chargement des projets.",
    );
  });
});
