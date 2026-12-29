import { ApiError } from "./client";

const ADMIN_DISABLED_MESSAGE =
  "L’API d’administration est désactivée. Configurez FERRUMQ_ADMIN_USER et FERRUMQ_ADMIN_PASSWORD sur le serveur.";
const NETWORK_ERROR_MESSAGE =
  "Impossible de joindre le serveur FerrumQ. Vérifiez votre connexion puis réessayez.";

export function loginErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return "Nom d’utilisateur ou mot de passe incorrect.";
    }
    if (error.status === 503) {
      return ADMIN_DISABLED_MESSAGE;
    }
    return (
      "La connexion a échoué (HTTP " +
      error.status +
      "). Réessayez dans quelques instants."
    );
  }
  if (error instanceof TypeError) {
    return NETWORK_ERROR_MESSAGE;
  }
  return "Une erreur inattendue est survenue pendant la connexion.";
}

export function projectsErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return "Votre session a expiré. Reconnectez-vous.";
    }
    if (error.status === 503) {
      return ADMIN_DISABLED_MESSAGE;
    }
    return "Impossible de charger les projets (HTTP " + error.status + ").";
  }
  if (error instanceof TypeError) {
    return NETWORK_ERROR_MESSAGE;
  }
  return "Une erreur inattendue est survenue pendant le chargement des projets.";
}

export function projectDetailErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return "Votre session a expiré. Reconnectez-vous.";
    }
    if (error.status === 503) {
      return ADMIN_DISABLED_MESSAGE;
    }
    return "Impossible de charger le projet (HTTP " + error.status + ").";
  }
  if (error instanceof TypeError) {
    return NETWORK_ERROR_MESSAGE;
  }
  return "Une erreur inattendue est survenue pendant le chargement du projet.";
}

export function projectScansErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return "Votre session a expiré. Reconnectez-vous.";
    }
    if (error.status === 503) {
      return ADMIN_DISABLED_MESSAGE;
    }
    return (
      "Impossible de charger l’historique des scans (HTTP " +
      error.status +
      ")."
    );
  }
  if (error instanceof TypeError) {
    return NETWORK_ERROR_MESSAGE;
  }
  return "Une erreur inattendue est survenue pendant le chargement des scans.";
}

export function projectSettingsErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return "Votre session a expiré. Reconnectez-vous.";
    }
    if (error.status === 404) {
      return "Ce projet n’existe plus.";
    }
    if (error.status === 503) {
      return ADMIN_DISABLED_MESSAGE;
    }
    if (error.status === 400) {
      return "Impossible d’enregistrer les paramètres : vérifiez le chemin SCM, la Quality Gate et les motifs d’exclusion.";
    }
    return (
      "Impossible d’enregistrer les paramètres (HTTP " + error.status + ")."
    );
  }
  if (error instanceof TypeError) {
    return NETWORK_ERROR_MESSAGE;
  }
  return "Une erreur inattendue est survenue pendant l’enregistrement des paramètres.";
}

export function deleteProjectErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return "Votre session a expiré. Reconnectez-vous.";
    }
    if (error.status === 404) {
      return "Ce projet n’existe plus.";
    }
    if (error.status === 503) {
      return ADMIN_DISABLED_MESSAGE;
    }
    return "Impossible de supprimer le projet (HTTP " + error.status + ").";
  }
  if (error instanceof TypeError) {
    return NETWORK_ERROR_MESSAGE;
  }
  return "Une erreur inattendue est survenue pendant la suppression du projet.";
}
