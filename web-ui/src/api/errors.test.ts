import { describe, expect, it } from "vitest";
import { ApiError } from "./client";
import {
  deleteProjectErrorMessage,
  deleteQualityGateErrorMessage,
  loginErrorMessage,
  projectDetailErrorMessage,
  projectScansErrorMessage,
  projectSettingsErrorMessage,
  projectsErrorMessage,
  qualityGateMutationErrorMessage,
  qualityGatesErrorMessage,
  scanDetailErrorMessage,
  sourceErrorMessage,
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

describe("scanDetailErrorMessage", () => {
  it("explains expired sessions, missing scans and HTTP failures", () => {
    expect(
      scanDetailErrorMessage(
        new ApiError(401, "unauthorized", "invalid admin credentials"),
      ),
    ).toBe("Votre session a expiré. Reconnectez-vous.");
    expect(
      scanDetailErrorMessage(new ApiError(404, "not_found", "scan not found")),
    ).toBe("Ce scan n’existe plus.");
    expect(
      scanDetailErrorMessage(new ApiError(500, "internal_error", "boom")),
    ).toBe("Impossible de charger le rapport de scan (HTTP 500).");
  });

  it("explains network and unexpected failures", () => {
    expect(scanDetailErrorMessage(new TypeError("fetch failed"))).toContain(
      "Impossible de joindre le serveur FerrumQ",
    );
    expect(scanDetailErrorMessage(new Error("boom"))).toBe(
      "Une erreur inattendue est survenue pendant le chargement du rapport de scan.",
    );
  });
});

describe("sourceErrorMessage", () => {
  it("explains missing SCM configuration and project path", () => {
    expect(
      sourceErrorMessage(
        new ApiError(503, "service_unavailable", "SCM source provider is not configured"),
      ),
    ).toContain("aucune forge SCM n’est configurée");
    expect(
      sourceErrorMessage(
        new ApiError(409, "conflict", "project has no SCM project path configured"),
      ),
    ).toBe(
      "Impossible de récupérer le code source : ce projet n’a pas de chemin SCM configuré.",
    );
  });

  it("explains invalid paths, missing files and forge failures", () => {
    expect(sourceErrorMessage(new ApiError(400, "bad_request", "bad path"))).toBe(
      "Impossible de récupérer le code source : le chemin du fichier est invalide.",
    );
    expect(sourceErrorMessage(new ApiError(404, "not_found", "missing file"))).toBe(
      "Le fichier source est introuvable à ce commit.",
    );
    expect(sourceErrorMessage(new ApiError(502, "bad_gateway", "forge error"))).toBe(
      "La forge SCM n’a pas pu fournir le code source. Réessayez dans quelques instants.",
    );
  });

  it("explains expired sessions, network and unexpected failures", () => {
    expect(
      sourceErrorMessage(new ApiError(401, "unauthorized", "expired")),
    ).toBe("Votre session a expiré. Reconnectez-vous.");
    expect(
      sourceErrorMessage(new ApiError(500, "internal_error", "boom")),
    ).toBe("Impossible de charger le code source (HTTP 500).");
    expect(sourceErrorMessage(new TypeError("fetch failed"))).toContain(
      "Impossible de joindre le serveur FerrumQ",
    );
    expect(sourceErrorMessage(new Error("boom"))).toBe(
      "Une erreur inattendue est survenue pendant le chargement du code source.",
    );
  });
});

describe("quality gate error messages", () => {
  it("explains gate list failures", () => {
    expect(
      qualityGatesErrorMessage(
        new ApiError(401, "unauthorized", "expired"),
      ),
    ).toBe("Votre session a expiré. Reconnectez-vous.");
    expect(
      qualityGatesErrorMessage(
        new ApiError(503, "service_unavailable", "admin API is disabled"),
      ),
    ).toContain("L’API d’administration est désactivée");
    expect(
      qualityGatesErrorMessage(new ApiError(500, "internal_error", "boom")),
    ).toBe("Impossible de charger les Quality Gates (HTTP 500).");
    expect(qualityGatesErrorMessage(new TypeError("fetch failed"))).toContain(
      "Impossible de joindre le serveur FerrumQ",
    );
    expect(qualityGatesErrorMessage(new Error("boom"))).toBe(
      "Une erreur inattendue est survenue pendant le chargement des Quality Gates.",
    );
  });

  it("explains gate mutation failures", () => {
    expect(
      qualityGateMutationErrorMessage(
        new ApiError(401, "unauthorized", "expired"),
      ),
    ).toBe("Votre session a expiré. Reconnectez-vous.");
    expect(
      qualityGateMutationErrorMessage(new ApiError(404, "not_found", "missing")),
    ).toBe("Cette Quality Gate n’existe plus.");
    expect(
      qualityGateMutationErrorMessage(new ApiError(400, "bad_request", "invalid")),
    ).toBe(
      "Impossible d’enregistrer la Quality Gate : vérifiez le nom et les seuils.",
    );
    expect(
      qualityGateMutationErrorMessage(new ApiError(409, "conflict", "duplicate")),
    ).toBe(
      "Conflit : ce nom est déjà utilisé ou la Quality Gate par défaut ne peut pas être retirée.",
    );
    expect(
      qualityGateMutationErrorMessage(
        new ApiError(503, "service_unavailable", "admin API is disabled"),
      ),
    ).toContain("L’API d’administration est désactivée");
    expect(
      qualityGateMutationErrorMessage(new ApiError(500, "internal_error", "boom")),
    ).toBe("Impossible d’enregistrer la Quality Gate (HTTP 500).");
    expect(
      qualityGateMutationErrorMessage(new TypeError("fetch failed")),
    ).toContain("Impossible de joindre le serveur FerrumQ");
    expect(qualityGateMutationErrorMessage(new Error("boom"))).toBe(
      "Une erreur inattendue est survenue pendant l’enregistrement de la Quality Gate.",
    );
  });

  it("explains gate deletion failures", () => {
    expect(
      deleteQualityGateErrorMessage(
        new ApiError(401, "unauthorized", "expired"),
      ),
    ).toBe("Votre session a expiré. Reconnectez-vous.");
    expect(
      deleteQualityGateErrorMessage(new ApiError(404, "not_found", "missing")),
    ).toBe("Cette Quality Gate n’existe plus.");
    expect(
      deleteQualityGateErrorMessage(new ApiError(409, "conflict", "attached")),
    ).toBe(
      "Cette Quality Gate ne peut pas être supprimée : elle est par défaut ou rattachée à au moins un projet.",
    );
    expect(
      deleteQualityGateErrorMessage(
        new ApiError(503, "service_unavailable", "admin API is disabled"),
      ),
    ).toContain("L’API d’administration est désactivée");
    expect(
      deleteQualityGateErrorMessage(new ApiError(500, "internal_error", "boom")),
    ).toBe("Impossible de supprimer la Quality Gate (HTTP 500).");
    expect(
      deleteQualityGateErrorMessage(new TypeError("fetch failed")),
    ).toContain("Impossible de joindre le serveur FerrumQ");
    expect(deleteQualityGateErrorMessage(new Error("boom"))).toBe(
      "Une erreur inattendue est survenue pendant la suppression de la Quality Gate.",
    );
  });
});
