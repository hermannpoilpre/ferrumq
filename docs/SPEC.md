🦀 Spécification Technique & Architecture : FerrumQ
The Lightweight, High-Performance Open-Source Code Quality & Security Platform
1. Vision et Objectifs du Projet
1.1 Problématique
SonarQube est la référence industrielle de la démarche Clean as You Code, mais son empreinte opérationnelle est prohibitive pour les infrastructures modernes (JVM lourde, consommation de RAM élevée > 2–4 Go au repos, index Elasticsearch complexe, éditions payantes bridant l’analyse multi-branches et PRs).
1.2 Proposition de Valeur
FerrumQ est un clone open-source, self-hosted et éco-conçu en Rust :
Ultra-rapide & économe : Moins de 30 Mo de RAM au repos, démarrage instantané (< 50 ms), zéro JVM.
Monobinaire / Conteneur Scratch : Un unique binaire compilé statiquement embarquant le serveur HTTP, les migrations et l’interface web.
Approche Clean as You Code native : Support complet des Pull Requests / Merge Requests, du diff Git unifié et des Quality Gates personnalisables sans restrictions de licence.
Agile & Standardisé : Ingestion directe des standards industriels ouverts : SARIF 2.1.0 (OASIS) pour la sécurité et les bugs, et LCOV / JaCoCo / Cobertura pour la couverture.
Zéro lock-in : Compatible GitLab, GitHub, Gitea et n’importe quel orchestrateur CI (Jenkins, GitLab CI, GitHub Actions, Drone).
2. Architecture Système
                      +-------------------------------------------------+
                      |              CI / CD Pipelines                  |
                      | (Jenkins, GitHub Actions, GitLab CI, Scanners)   |
                      +-------------------------------------------------+
                                               |
                               POST /api/v1/ingest (SARIF + Coverage + Diff)
                                               |
+----------------------------------------------v-------------------------------------+
|                                   FerrumQ Engine                                   |
|                                                                                    |
|  +---------------------+   +---------------------+   +--------------------------+  |
|  |     HTTP Layer      |   |    Security/Auth    |   |     Parsers (Zero-Copy)  |  |
|  |   (Axum / Tokio)    |---|  (JWT, Session,     |---|  • SARIF 2.1.0 (serde_json) |
|  |                     |   |   API Bearer Token) |   |  • LCOV / JaCoCo (quick-xml)| |
|  +---------------------+   +---------------------+   |  • Git Unified Diff      |  |
|             |                                        +--------------------------+  |
|             v                                                      |               |
|  +--------------------------------------------------------------+  |               |
|  |                      Core Analysis Engine                    |<-+               |
|  |  • Glob Pattern Matcher (Exclusions d'analyse et couverture)  |                  |
|  |  • Line Intersection Engine (Issues & Coverage sur le Diff)  |                  |
|  |  • Quality Gate Evaluator & Historisation (JSON Snapshot)     |                  |
|  +--------------------------------------------------------------+                  |
|             |                                                                      |
|             v                                                                      |
|  +---------------------+   +---------------------+   +--------------------------+  |
|  |   Database Layer    |   |    SCM Integrator   |   |   Embedded Web Frontend  |  |
|  |    (SQLx Async)     |   |  (GitLab / GitHub / |   |    (Single Page App      |  |
|  | PostgreSQL / SQLite |   |    Gitea REST API)  |   |    React/Tailwind dist)  |  |
|  +---------------------+   +---------------------+   +--------------------------+  |
+------------------------------------------------------------------------------------+
2.1 Choix Technologiques Recommandés
Langage : Rust (édition 2021+).
Framework Web Asynchrone : Axum (fondé sur Tokio et Tower, écosystème officiel Tokio).
Accès Base de Données : SQLx (requêtes typées au compile-time, pool de connexions asynchrone, migrations automatiques).
Bases supportées : PostgreSQL 14+ (production) et SQLite (évaluation locale / edge).
Parsing :
XML : quick-xml (streaming rapide pour les gros fichiers JaCoCo/Cobertura).
JSON : serde_json avec parsing zero-copy ou streaming.
Glob : globset (moteur officiel de ripgrep, compilation en automate DFA hyper-performant).
Frontend embarqué : React/TypeScript ou Svelte avec Tailwind CSS, packagé via rust-embed dans le binaire Rust.
3. Modèle de Données Relationnel
-- 1. Quality Gates
CREATE TABLE quality_gates (
    id VARCHAR(36) PRIMARY KEY,
    name VARCHAR(255) NOT NULL UNIQUE,
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    
    -- Conditions Nouveau Code (Diff)
    min_new_coverage REAL,
    max_new_errors INT,
    max_new_warnings INT,
    
    -- Conditions Globales
    min_coverage REAL,
    max_errors INT,
    max_warnings INT,
    
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Projets
CREATE TABLE projects (
    id VARCHAR(36) PRIMARY KEY,
    slug VARCHAR(255) NOT NULL UNIQUE,
    name VARCHAR(255) NOT NULL,
    default_branch VARCHAR(255) NOT NULL DEFAULT 'main',
    scm_project_path VARCHAR(255),               -- Ex: "organisation/mon-projet"
    quality_gate_id VARCHAR(36) REFERENCES quality_gates(id) ON DELETE SET NULL,
    analysis_exclusions JSONB,                   -- Ex: ["**/*.sql", "test/**"]
    coverage_exclusions JSONB,                   -- Ex: ["**/*.config.*", "migrations/**"]
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Scans / Analyses
CREATE TABLE scans (
    id VARCHAR(36) PRIMARY KEY,
    project_id VARCHAR(36) NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    branch VARCHAR(255) NOT NULL,
    commit_sha VARCHAR(40) NOT NULL,
    pull_request_id VARCHAR(255),
    status VARCHAR(10) NOT NULL,                 -- 'PASS' | 'FAIL'
    
    -- Métriques globales
    coverage_percent REAL,
    total_lines INT,
    covered_lines INT,
    issue_counts JSONB NOT NULL,                 -- {"error": 0, "warning": 2, "note": 5}
    
    -- Métriques Nouveau Code (Diff)
    has_diff BOOLEAN NOT NULL DEFAULT FALSE,
    new_coverage_percent REAL,
    new_lines_total INT,
    new_lines_covered INT,
    new_issue_counts JSONB,                      -- {"error": 0, "warning": 0, "note": 1}
    
    -- Historisation de la Quality Gate
    quality_gate_id VARCHAR(36) REFERENCES quality_gates(id) ON DELETE SET NULL,
    quality_gate_snapshot JSONB,                 -- Capture figée des règles lors de l'exécution
    
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Anomalies de code (Issues)
CREATE TABLE issues (
    id VARCHAR(36) PRIMARY KEY,
    scan_id VARCHAR(36) NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
    fingerprint VARCHAR(255) NOT NULL,
    tool VARCHAR(255) NOT NULL,
    rule_id VARCHAR(255) NOT NULL,
    severity VARCHAR(50) NOT NULL,               -- 'error' | 'warning' | 'note'
    message TEXT NOT NULL,
    file_path TEXT NOT NULL,
    start_line INT,
    end_line INT,
    raw_sarif JSONB,
    is_on_new_code BOOLEAN NOT NULL DEFAULT FALSE
);

-- 5. Couverture par fichier
CREATE TABLE file_coverages (
    id VARCHAR(36) PRIMARY KEY,
    scan_id VARCHAR(36) NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
    file_path TEXT NOT NULL,
    lines_found INT NOT NULL,
    lines_hit INT NOT NULL,
    uncovered_lines JSONB,                       -- [12, 14, 15, ...]
    new_lines_found INT,
    new_lines_hit INT
);

-- 6. Paramètres Système Généraux (SCM Forge & Auth)
CREATE TABLE system_settings (
    key VARCHAR(100) PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_scans_project_branch ON scans(project_id, branch, created_at DESC);
CREATE INDEX idx_issues_scan_severity ON issues(scan_id, severity);
CREATE INDEX idx_issues_scan_new_code ON issues(scan_id, is_on_new_code);
CREATE INDEX idx_coverages_scan ON file_coverages(scan_id);
4. Moteur de Calcul & Algorithmes (Clean as You Code)
4.1 Stratégie de Résolution du Diff
Le diff est une projection mathématique des lignes ajoutées ou modifiées dans le nouvel état du code source par rapport à un point de référence.
Sur Pull Request / Merge Request :
Le diff doit être calculé entre le point de divergence commun (merge-base) de la branche cible et le commit courant :
git diff origin/<target_branch>...HEAD
Le système accepte ce diff soit fourni dans le payload multipart (recommandé pour éviter tout appel réseau), soit interrogé automatiquement via l’API de la forge (GitLab, GitHub, Gitea).
Sur les branches principales (main, develop, etc.) :
Si aucun patch n’est fourni, FerrumQ recherche en base le scan immédiatement antérieur sur cette même branche pour le projet.
S’il existe (previous_commit_sha), FerrumQ génère le diff entre les deux commits via l’API de comparaison de la forge (/compare?from=...&to=...).
4.2 Algorithme de Parsing du Diff Unifié (UnifiedDiffParser)
Détection des fichiers cibles via les en-têtes +++ b/<path>.
Détection des en-têtes de hunks : @@ -old_start,old_count +new_start,new_count @@.
Suivi du curseur current_new_line :
Ligne débutant par + : la ligne est ajoutée à l’ensemble HashSet<u32> des lignes modifiées du fichier, current_new_line s’incrémente.
Ligne débutant par - : ignorée (code supprimé de l’ancienne version).
Ligne de contexte (débutant par espace ou neutre) : current_new_line s’incrémente.
4.3 Filtrage des Exclusions (Glob Engine)
Utilisation de motifs glob POSIX : **/*.sql, tests/**, src/generated/**.
Les fichiers correspondant à analysis_exclusions sont écartés avant le traitement SARIF (aucune issue générée, pas d’impact sur la Quality Gate).
Les fichiers correspondant à coverage_exclusions sont écartés avant le calcul LCOV/JaCoCo (ils ne comptent pas dans total_lines ni dans le pourcentage).
4.4 Calcul de Couverture sur le Nouveau Code
Pour chaque fichier de couverture :
Récupération des lignes exécutables couvertes (covered_lines) et non couvertes (uncovered_lines).
Intersection avec l’ensemble des lignes du diff pour ce fichier :
Si la ligne du diff est dans covered_lines : new_lines_found += 1, new_lines_hit += 1.
Si la ligne du diff est dans uncovered_lines : new_lines_found += 1.
Si la ligne du diff n’est dans aucun des deux (ex: commentaire, import, accolade) : ignorée (ne dégrade pas le score).
new_coverage_percent = (new_lines_covered / new_lines_total) * 100.
4.5 Intersection des Anomalies SARIF
Pour chaque résultat SARIF :
Si start_line..=end_line croise au moins une ligne du diff, le flag is_on_new_code = true est appliqué.
new_issue_counts (error, warning, note) est incrémenté.
5. Spécification de l’API REST
5.1 Ingestion de Scan
POST /api/v1/ingest
Authentification : Authorization: Bearer <INGEST_API_TOKEN>
Content-Type : multipart/form-data
Champ
Type
Obligatoire
Description
projectSlug
String
Oui
Identifiant unique du projet (ex: core-api)
projectName
String
Non
Nom d’affichage du projet (défaut = slug)
branch
String
Oui
Branche Git analysée (ex: feature/auth-jwt)
commitSha
String (40 hex)
Oui
SHA1/SHA256 du commit analysé
defaultBranch
String
Non
Branche par défaut du projet si création
pullRequestId
String
Non
Numéro / IID de la PR/MR
diff
File / Text
Non
Diff Git unifié (diff.patch)
sarif
File(s)
Non
Rapport(s) d’analyse statique au format SARIF
coverage
File(s)
Non
Rapport(s) de couverture (LCOV ou JaCoCo XML)
analysisExclusions
String / JSON
Non
Surcharge CI de patterns d’exclusion d’analyse
coverageExclusions
String / JSON
Non
Surcharge CI de patterns d’exclusion de couverture
Réponse HTTP 201 :
{
  "success": true,
  "scanId": "f47ac10b-58cc-4372-a567-0e02b2c3d479",
  "status": "PASS",
  "coveragePercent": 84.5,
  "issueCounts": { "error": 0, "warning": 2, "note": 10 },
  "hasDiff": true,
  "newCoveragePercent": 92.3,
  "newIssueCounts": { "error": 0, "warning": 0, "note": 1 },
  "qualityGate": {
    "name": "FerrumQ Way (Défaut)",
    "minNewCoverage": 80.0,
    "maxNewErrors": 0,
    "minCoverage": 75.0,
    "maxErrors": 0
  }
}
5.2 Administration des Quality Gates
GET /api/v1/admin/quality-gates : Liste de toutes les gates avec compteur de projets rattachés.
POST /api/v1/admin/quality-gates : Création d’une gate.
PUT /api/v1/admin/quality-gates/{id} : Mise à jour des seuils / définition par défaut.
DELETE /api/v1/admin/quality-gates/{id} : Suppression (bloquée si gate par défaut ou rattachée à $\ge 1$ projet).
5.3 Projets & Paramètres
GET /api/v1/projects : Liste des projets avec statut du dernier scan de la branche par défaut.
GET /api/v1/projects/{slug} : Détail du projet et historique des scans filtrable.
PATCH /api/v1/admin/projects/{slug} : Mise à jour de la qualityGateId, analysisExclusions, coverageExclusions.
DELETE /api/v1/admin/projects/{slug} : Suppression définitive du projet et cascade complète.
5.4 Inspection du Code Source
GET /api/v1/source?scanId=...&filePath=... :
Récupère le code source brut et les annotations git-blame via l’API de la forge configurée (ou système de fichiers local).
6. Sécurité & Authentification
Jeton d’Ingestion CI :
Variable FERRUMQ_INGEST_TOKEN. Vérification à temps constant (subtle::ConstantTimeEq) pour éviter les attaques par canal auxiliaire (timing attacks).
Authentification Web Utilisateur :
Mode Local : Utilisateur admin initial via variables d’environnement (FERRUMQ_ADMIN_USER, FERRUMQ_ADMIN_PASSWORD). Mots de passe hashés avec Argon2id.
Mode OIDC / OAuth2 standard : Compatible avec tout fournisseur OpenID Connect (Keycloak, GitLab, GitHub, Authentik, Okta, Microsoft Entra).
Détection des rôles via claims OIDC (roles ou groups).
Contrôle d’accès basé sur les rôles (RBAC) :
User : Consultation des projets, scans, rapports, code source et historique.
Admin : Gestion des Quality Gates, modification des exclusions, suppression de projets, configuration des forges SCM.
7. Structure Recommandée du Dépôt Rust
ferrumq/
├── Cargo.toml
├── src/
│   ├── main.rs                   # Point d'entrée de l'application
│   ├── config.rs                 # Variables d'environnement & configuration
│   ├── error.rs                  # Gestion unifiée des erreurs (thiserror/anyhow)
│   ├── db/
│   │   ├── mod.rs                # Pool SQLx et helpers
│   │   └── migrations/           # Scripts SQL embarqués (sqlx::migrate!)
│   ├── models/                   # Entités et structures Serde
│   │   ├── project.rs
│   │   ├── scan.rs
│   │   ├── issue.rs
│   │   └── quality_gate.rs
│   ├── engine/                   # Moteur d'analyse & calcul
│   │   ├── diff_parser.rs        # Parser de diff unifié Git
│   │   ├── glob_matcher.rs       # Filtrage des exclusions
│   │   ├── sarif_parser.rs       # Parser SARIF 2.1.0
│   │   ├── coverage_parser.rs    # Parser LCOV & JaCoCo
│   │   └── gate_evaluator.rs     # Évaluation des règles & snapshots
│   ├── scm/                      # Connecteurs de forges Git
│   │   ├── client.rs             # Trait ScmProvider
│   │   ├── gitlab.rs             # Client GitLab v4
│   │   └── github.rs             # Client GitHub REST
│   ├── api/                      # Routes HTTP (Axum)
│   │   ├── auth.rs
│   │   ├── ingest.rs
│   │   ├── projects.rs
│   │   ├── quality_gates.rs
│   │   └── source.rs
│   └── web/                      # Serveur de fichiers statiques embarqués
└── web-ui/                       # Application Frontend (React/Vite/Tailwind)
    ├── package.json
    └── src/
8. Stratégie de Packaging & Déploiement
8.1 Dockerfile Multi-Stage Ultra-Léger (< 20 Mo)
# Stage 1: Build Frontend
FROM node:22-alpine AS frontend-builder
WORKDIR /app
COPY web-ui/package*.json ./
RUN npm ci
COPY web-ui/ ./
RUN npm run build

# Stage 2: Build Rust Binary
FROM rust:1.82-alpine AS backend-builder
RUN apk add --no-cache musl-dev
WORKDIR /app
COPY Cargo.* ./
COPY src/ ./src/
COPY --from=frontend-builder /app/dist ./web-ui/dist
ENV SQLX_OFFLINE=true
RUN cargo build --release --target x86_64-unknown-linux-musl

# Stage 3: Image finale minimale
FROM scratch
COPY --from=backend-builder /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/
COPY --from=backend-builder /app/target/x86_64-unknown-linux-musl/release/ferrumq /ferrumq
EXPOSE 8080
ENTRYPOINT ["/ferrumq"]
8.2 Configuration par Variables d’Environnement
FERRUMQ_DATABASE_URL : postgres://user:pass@host:5432/ferrumq ou sqlite:///data/ferrumq.db.
FERRUMQ_INGEST_TOKEN : Clé secrète de communication avec les runners CI.
FERRUMQ_PORT : Port d’écoute (défaut : 8080).
FERRUMQ_SCM_TYPE : gitlab ou github.
FERRUMQ_SCM_URL : URL de l’instance (ex: https://gitlab.com ou https://github.com).
FERRUMQ_SCM_TOKEN : Jeton d’API de la forge pour l’accès aux diffs et au code source.
