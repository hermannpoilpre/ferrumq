# FerrumQ Web UI

Interface React/TypeScript/Vite/Tailwind de FerrumQ.

## Commandes

- `npm ci` : installer les dépendances.
- `npm run dev` : lancer le serveur de développement Vite sur le port 5173 avec proxy `/api` vers `http://localhost:8080`.
- `npm run build` : vérifier les types et produire `dist/`.
- `npm run typecheck` : vérifier les types sans générer de fichiers.
- `npm test` : exécuter les tests Vitest avec jsdom et Testing Library.

Sur une machine où Node local est indisponible, les commandes peuvent être lancées dans `node:22-alpine` avec le dossier `web-ui` monté dans `/app`.
