import { describe, expect, it } from "vitest";
import { ApiError } from "./client";
import {
  deleteProjectErrorMessage,
  loginErrorMessage,
  projectDetailErrorMessage,
  projectScansErrorMessage,
  projectSettingsErrorMessage,
  projectsErrorMessage,
} from "./errors";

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

describe("projectDetailErrorMessage", () => {
  it("explains an expired session", () => {
    expect(
      projectDetailErrorMessage(
        new ApiError(401, "unauthorized", "invalid admin credentials"),
      ),
    ).toBe("Votre session a expiré. Reconnectez-vous.");
  });

  it("explains when the admin API is disabled", () => {
    expect(
      projectDetailErrorMessage(
        new ApiError(503, "service_unavailable", "admin API is disabled"),
      ),
    ).toContain("L’API d’administration est désactivée");
  });

  it("reports HTTP, network and unexpected failures", () => {
    expect(
      projectDetailErrorMessage(new ApiError(500, "internal_error", "boom")),
    ).toBe("Impossible de charger le projet (HTTP 500).");
    expect(projectDetailErrorMessage(new TypeError("fetch failed"))).toContain(
      "Impossible de joindre le serveur FerrumQ",
    );
    expect(projectDetailErrorMessage(new Error("boom"))).toBe(
      "Une erreur inattendue est survenue pendant le chargement du projet.",
    );
  });
});

describe("projectScansErrorMessage", () => {
  it("explains an expired session", () => {
    expect(
      projectScansErrorMessage(
        new ApiError(401, "unauthorized", "invalid admin credentials"),
      ),
    ).toBe("Votre session a expiré. Reconnectez-vous.");
  });

  it("explains when the admin API is disabled", () => {
    expect(
      projectScansErrorMessage(
        new ApiError(503, "service_unavailable", "admin API is disabled"),
      ),
    ).toContain("L’API d’administration est désactivée");
  });

  it("reports HTTP, network and unexpected failures", () => {
    expect(
      projectScansErrorMessage(new ApiError(500, "internal_error", "boom")),
    ).toBe("Impossible de charger l’historique des scans (HTTP 500).");
    expect(projectScansErrorMessage(new TypeError("fetch failed"))).toContain(
      "Impossible de joindre le serveur FerrumQ",
    );
    expect(projectScansErrorMessage(new Error("boom"))).toBe(
      "Une erreur inattendue est survenue pendant le chargement des scans.",
    );
  });
});

describe("projectSettingsErrorMessage", () => {
  it("explains an expired session and a deleted project", () => {
    expect(
      projectSettingsErrorMessage(
        new ApiError(401, "unauthorized", "invalid admin credentials"),
      ),
    ).toBe("Votre session a expiré. Reconnectez-vous.");
    expect(
      projectSettingsErrorMessage(
        new ApiError(404, "not_found", "project not found"),
      ),
    ).toBe("Ce projet n’existe plus.");
  });

  it("explains validation and disabled admin errors", () => {
    expect(
      projectSettingsErrorMessage(
        new ApiError(400, "validation_error", "invalid glob pattern"),
      ),
    ).toContain("vérifiez le chemin SCM, la Quality Gate et les motifs");
    expect(
      projectSettingsErrorMessage(
        new ApiError(503, "service_unavailable", "admin API is disabled"),
      ),
    ).toContain("L’API d’administration est désactivée");
  });

  it("reports HTTP, network and unexpected failures", () => {
    expect(
      projectSettingsErrorMessage(
        new ApiError(500, "internal_error", "boom"),
      ),
    ).toBe("Impossible d’enregistrer les paramètres (HTTP 500).");
    expect(
      projectSettingsErrorMessage(new TypeError("fetch failed")),
    ).toContain("Impossible de joindre le serveur FerrumQ");
    expect(projectSettingsErrorMessage(new Error("boom"))).toBe(
      "Une erreur inattendue est survenue pendant l’enregistrement des paramètres.",
    );
  });
});

describe("deleteProjectErrorMessage", () => {
  it("explains an expired session and a deleted project", () => {
    expect(
      deleteProjectErrorMessage(
        new ApiError(401, "unauthorized", "invalid admin credentials"),
      ),
    ).toBe("Votre session a expiré. Reconnectez-vous.");
    expect(
      deleteProjectErrorMessage(
        new ApiError(404, "not_found", "project not found"),
      ),
    ).toBe("Ce projet n’existe plus.");
  });

  it("explains when the admin API is disabled", () => {
    expect(
      deleteProjectErrorMessage(
        new ApiError(503, "service_unavailable", "admin API is disabled"),
      ),
    ).toContain("L’API d’administration est désactivée");
  });

  it("reports HTTP, network and unexpected failures", () => {
    expect(
      deleteProjectErrorMessage(new ApiError(500, "internal_error", "boom")),
    ).toBe("Impossible de supprimer le projet (HTTP 500).");
    expect(deleteProjectErrorMessage(new TypeError("fetch failed"))).toContain(
      "Impossible de joindre le serveur FerrumQ",
    );
    expect(deleteProjectErrorMessage(new Error("boom"))).toBe(
      "Une erreur inattendue est survenue pendant la suppression du projet.",
    );
  });
});
