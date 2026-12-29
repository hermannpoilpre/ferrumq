# FerrumQ

Alternative open-source, légère et auto-hébergée à SonarQube, écrite en Rust. Un unique binaire embarque le serveur HTTP, les migrations SQLx et l’interface React/Vite/Tailwind.

## Prérequis

- Rust 1.94
- Node.js 22 et npm pour construire l’interface
- Docker pour l’image conteneur

## Développement local

Construire d’abord le frontend afin que ses fichiers soient embarqués par `rust-embed` :

```bash
cd web-ui
npm ci
npm run build
cd ..
```

Lancer ensuite le backend :

```bash
export FERRUMQ_ADMIN_USER=admin
export FERRUMQ_ADMIN_PASSWORD=admin-password
export FERRUMQ_INGEST_TOKEN=ci-secret-token
cargo run --bin ferrumq
```

L’interface est servie sur `http://localhost:8080` avec fallback SPA pour les routes client. Sans `web-ui/dist`, le backend compile et l’API reste disponible, mais les routes de l’interface renvoient `503`.

Les variables reconnues sont `FERRUMQ_DATABASE_URL`, `FERRUMQ_PORT`, `FERRUMQ_INGEST_TOKEN`, `FERRUMQ_ADMIN_USER`, `FERRUMQ_ADMIN_PASSWORD`, `FERRUMQ_SCM_TYPE`, `FERRUMQ_SCM_URL` et `FERRUMQ_SCM_TOKEN`. Le détail de configuration figure dans `docs/SPEC.md`.

## Tests et vérifications

Frontend :

```bash
cd web-ui
npm run typecheck
npm test
npm run build
```

Backend :

```bash
cargo fmt --all -- --check
cargo test --all-targets
cargo clippy --all-targets -- -D warnings
```

## Docker

L’image multi-étages construit le frontend avec `node:22-alpine`, compile le binaire statique Rust avec les assets embarqués, puis produit une image finale `scratch` minimale. Le conteneur s’exécute avec l’UID/GID `65532` et conserve sa base SQLite dans le volume `/data`.

```bash
docker build -t ferrumq:local .
docker run --rm -p 8080:8080 \
  -v ferrumq-data:/data \
  -e FERRUMQ_ADMIN_USER=admin \
  -e FERRUMQ_ADMIN_PASSWORD=admin-password \
  -e FERRUMQ_INGEST_TOKEN=ci-secret-token \
  ferrumq:local
```

Avec un volume nommé, Docker reprend les permissions du répertoire `/data` lors de son initialisation. Pour un bind mount sur un hôte Linux, rendre le répertoire accessible à l’UID/GID `65532` avant le démarrage, par exemple avec `chown 65532:65532 ./ferrumq-data`.

L’image expose `/` pour l’interface, `/health` pour le contrôle de santé et `/api/v1/*` pour l’API.
