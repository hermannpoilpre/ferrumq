# FerrumQ Web UI

Interface React/TypeScript/Vite/Tailwind de FerrumQ.

## Fonctionnalités actuelles

- Connexion administrateur par HTTP Basic avec les identifiants `FERRUMQ_ADMIN_USER` et `FERRUMQ_ADMIN_PASSWORD` configurés sur le serveur.
- Session conservée uniquement dans `sessionStorage` pour l’onglet courant ; le mot de passe n’est jamais enregistré.
- Routes protégées avec redirection vers `/login` puis retour à la page demandée après authentification.
- Tableau de bord des projets : dernier scan sur la branche par défaut, Quality Gate, couverture globale, couverture du nouveau code et compteurs d’issues.
- États de chargement, d’erreur, de liste vide et de projet sans scan, avec actualisation manuelle et déconnexion.
- Détail d’un projet : métadonnées, Quality Gate résolue, historique des scans filtrable par branche et pull request, pagination « Charger plus » et états vide ou en erreur.
- Paramètres du projet : chemin SCM, Quality Gate et exclusions d’analyse ou de couverture modifiables via `PATCH`.
- Suppression sécurisée d’un projet : confirmation par saisie exacte du slug puis redirection vers la liste des projets.
- Rapport détaillé d’un scan : métadonnées, métriques, Quality Gate figée, issues, couverture par fichier et visionneuse de code source avec lignes non couvertes et annotations git-blame.
- Gestion des Quality Gates : liste avec seuils et compteur de projets, création, modification, changement de gate par défaut, validation des seuils et suppression confirmée avec invariants serveur.

## Commandes

- `npm ci` : installer les dépendances.
- `npm run dev` : lancer le serveur de développement Vite sur le port 5173 avec proxy `/api` vers `http://localhost:8080`.
- `npm run build` : vérifier les types et produire `dist/`.
- `npm run typecheck` : vérifier les types sans générer de fichiers.
- `npm test` : exécuter les tests Vitest avec jsdom et Testing Library.

Sur une machine où Node local est indisponible, les commandes peuvent être lancées dans `node:22-alpine` avec le dossier `web-ui` monté dans `/app`.
