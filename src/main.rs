use anyhow::Context;
use ferrumq::api::auth::AdminAuth;
use ferrumq::build_router;
use ferrumq::config::Config;
use ferrumq::db::Database;
use ferrumq::scm::ScmClient;
use ferrumq::AppState;
use tokio::net::TcpListener;
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    init_tracing();

    let config = Config::from_env().context("invalid FerrumQ configuration")?;
    if config.ingest_token.is_none() {
        tracing::warn!(
            "FERRUMQ_INGEST_TOKEN is not set; CI ingestion will be disabled until it is configured"
        );
    }

    let database = Database::connect(&config.database_url)
        .await
        .context("failed to initialize database")?;
    database
        .migrate()
        .await
        .context("failed to run database migrations")?;
    tracing::info!("database ready");

    let admin_auth = AdminAuth::from_parts(
        config.admin_user.as_deref(),
        config.admin_password.as_deref(),
    )
    .context("invalid admin authentication configuration")?;
    if admin_auth.is_none() {
        tracing::warn!(
            "FERRUMQ_ADMIN_USER and FERRUMQ_ADMIN_PASSWORD are not set; the admin API will be disabled"
        );
    }

    let scm = ScmClient::from_config(&config).context("invalid SCM configuration")?;
    match scm.as_ref() {
        Some(client) => tracing::info!(
            provider = %client.provider(),
            "SCM provider configured"
        ),
        None => tracing::info!(
            "no SCM provider configured; automatic diff resolution and source inspection are disabled"
        ),
    }

    if config.public_url.is_none() {
        tracing::warn!(
            "FERRUMQ_PUBLIC_URL is not set; GitLab commit statuses will not link back to FerrumQ"
        );
    }

    let addr = config.bind_addr();
    let state = AppState {
        db: database,
        ingest_token: config.ingest_token,
        admin_auth,
        scm,
        public_url: config.public_url,
    };
    let listener = TcpListener::bind(addr)
        .await
        .with_context(|| format!("failed to bind {addr}"))?;
    tracing::info!(%addr, version = env!("CARGO_PKG_VERSION"), "FerrumQ listening");

    axum::serve(listener, build_router(state))
        .with_graceful_shutdown(shutdown_signal())
        .await
        .context("HTTP server failed")?;

    Ok(())
}

fn init_tracing() {
    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));
    tracing_subscriber::fmt().with_env_filter(filter).init();
}

async fn shutdown_signal() {
    let ctrl_c = async {
        if let Err(error) = tokio::signal::ctrl_c().await {
            tracing::error!(%error, "failed to install Ctrl+C handler");
        }
    };

    #[cfg(unix)]
    let terminate = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut signal) => {
                signal.recv().await;
            }
            Err(error) => {
                tracing::error!(%error, "failed to install SIGTERM handler");
                std::future::pending::<()>().await;
            }
        }
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
    tracing::info!("shutdown signal received");
}
