//! Embedded single-page application assets and SPA fallback routing.

use axum::body::Body;
use axum::extract::OriginalUri;
use axum::http::header::{ALLOW, CACHE_CONTROL, CONTENT_LENGTH, CONTENT_TYPE};
use axum::http::{HeaderValue, Method, StatusCode, Uri};
use axum::response::{IntoResponse, Response};

use crate::error::AppError;

const INDEX_HTML: &str = "index.html";
const ASSET_PREFIX: &str = "assets/";
const IMMUTABLE_CACHE_CONTROL: &str = "public, max-age=31536000, immutable";
const REVALIDATE_CACHE_CONTROL: &str = "no-cache";

#[derive(rust_embed::RustEmbed)]
#[folder = "web-ui/dist/"]
#[allow_missing = true]
struct EmbeddedAssets;

/// Serves static assets and falls back to `index.html` for client-side routes.
pub async fn spa_fallback(method: Method, OriginalUri(uri): OriginalUri) -> Response {
    render_spa(&method, &uri, |path| {
        <EmbeddedAssets as rust_embed::RustEmbed>::get(path).map(|file| file.data.into_owned())
    })
}

enum RequestedPath<'a> {
    Index,
    Asset(&'a str),
    Invalid,
}

fn requested_path(path: &str) -> RequestedPath<'_> {
    let trimmed = path.strip_prefix('/').unwrap_or(path);
    if trimmed.is_empty() {
        return RequestedPath::Index;
    }

    if trimmed.split('/').any(|segment| {
        segment.is_empty() || segment == "." || segment == ".." || segment.contains('\\')
    }) {
        return RequestedPath::Invalid;
    }

    RequestedPath::Asset(trimmed)
}

fn render_spa<F>(method: &Method, uri: &Uri, lookup: F) -> Response
where
    F: Fn(&str) -> Option<Vec<u8>>,
{
    let path = uri.path();

    if is_api_path(path) {
        return AppError::NotFound(format!("route {path}")).into_response();
    }

    if method != Method::GET && method != Method::HEAD {
        let mut response = StatusCode::METHOD_NOT_ALLOWED.into_response();
        response
            .headers_mut()
            .insert(ALLOW, HeaderValue::from_static("GET, HEAD"));
        return response;
    }

    match requested_path(path) {
        RequestedPath::Invalid => AppError::NotFound(format!("asset {path}")).into_response(),
        RequestedPath::Asset(asset_path) => {
            if let Some(data) = lookup(asset_path) {
                return asset_response(asset_path, data, method);
            }

            if asset_path.starts_with(ASSET_PREFIX) {
                return AppError::NotFound(format!("asset {asset_path}")).into_response();
            }

            serve_index(&lookup, method)
        }
        RequestedPath::Index => serve_index(&lookup, method),
    }
}

fn is_api_path(path: &str) -> bool {
    path == "/api" || path.starts_with("/api/")
}

fn serve_index<F>(lookup: &F, method: &Method) -> Response
where
    F: Fn(&str) -> Option<Vec<u8>>,
{
    match lookup(INDEX_HTML) {
        Some(data) => asset_response(INDEX_HTML, data, method),
        None => AppError::ServiceUnavailable(
            "frontend assets are not embedded; build web-ui before starting FerrumQ".to_string(),
        )
        .into_response(),
    }
}

fn asset_response(path: &str, data: Vec<u8>, method: &Method) -> Response {
    let content_type = content_type_for(path);
    let cache_control = cache_control_for(path);
    let content_length = data.len();
    let body = if method == Method::HEAD {
        Body::empty()
    } else {
        Body::from(data)
    };

    let mut response = Response::new(body);
    *response.status_mut() = StatusCode::OK;

    let headers = response.headers_mut();
    headers.insert(
        CONTENT_TYPE,
        HeaderValue::from_str(&content_type)
            .unwrap_or_else(|_| HeaderValue::from_static("application/octet-stream")),
    );
    headers.insert(CACHE_CONTROL, HeaderValue::from_static(cache_control));
    headers.insert(
        CONTENT_LENGTH,
        HeaderValue::from_str(&content_length.to_string()).expect("content length is valid ASCII"),
    );

    response
}

fn cache_control_for(path: &str) -> &'static str {
    if path.starts_with(ASSET_PREFIX) {
        IMMUTABLE_CACHE_CONTROL
    } else {
        REVALIDATE_CACHE_CONTROL
    }
}

fn content_type_for(path: &str) -> String {
    let mime = mime_guess::from_path(path).first_or_octet_stream();
    let value = mime.to_string();
    if value.starts_with("text/")
        || matches!(
            value.as_str(),
            "application/javascript" | "application/json" | "image/svg+xml"
        )
    {
        format!("{value}; charset=utf-8")
    } else {
        value
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::to_bytes;

    const INDEX_BODY: &[u8] = b"<!doctype html><html><body><div id=\"root\"></div></body></html>";
    const JS_BODY: &[u8] = b"console.log('ferrumq');";

    fn fake_lookup(path: &str) -> Option<Vec<u8>> {
        match path {
            "index.html" => Some(INDEX_BODY.to_vec()),
            "assets/index-abc123.js" => Some(JS_BODY.to_vec()),
            _ => None,
        }
    }

    async fn response_parts(response: Response) -> (StatusCode, axum::http::HeaderMap, Vec<u8>) {
        let status = response.status();
        let headers = response.headers().clone();
        let body = to_bytes(response.into_body(), 64 * 1024)
            .await
            .expect("body should be readable");
        (status, headers, body.to_vec())
    }

    #[tokio::test]
    async fn root_serves_index_with_revalidation_cache_and_html_content_type() {
        let response = render_spa(&Method::GET, &Uri::from_static("/"), fake_lookup);
        let (status, headers, body) = response_parts(response).await;

        assert_eq!(status, StatusCode::OK);
        assert_eq!(body, INDEX_BODY);
        assert_eq!(headers[CONTENT_TYPE], "text/html; charset=utf-8");
        assert_eq!(headers[CACHE_CONTROL], REVALIDATE_CACHE_CONTROL);
        assert_eq!(
            headers[CONTENT_LENGTH],
            INDEX_BODY.len().to_string().as_str()
        );
    }

    #[tokio::test]
    async fn hashed_asset_serves_content_type_and_immutable_cache() {
        let response = render_spa(
            &Method::GET,
            &Uri::from_static("/assets/index-abc123.js"),
            fake_lookup,
        );
        let (status, headers, body) = response_parts(response).await;

        assert_eq!(status, StatusCode::OK);
        assert_eq!(body, JS_BODY);
        assert_eq!(headers[CONTENT_TYPE], "text/javascript; charset=utf-8");
        assert_eq!(headers[CACHE_CONTROL], IMMUTABLE_CACHE_CONTROL);
    }

    #[tokio::test]
    async fn client_route_falls_back_to_index() {
        let response = render_spa(
            &Method::GET,
            &Uri::from_static("/projects/core-api"),
            fake_lookup,
        );
        let (status, headers, body) = response_parts(response).await;

        assert_eq!(status, StatusCode::OK);
        assert_eq!(body, INDEX_BODY);
        assert_eq!(headers[CONTENT_TYPE], "text/html; charset=utf-8");
        assert_eq!(headers[CACHE_CONTROL], REVALIDATE_CACHE_CONTROL);
    }

    #[tokio::test]
    async fn missing_asset_returns_json_404() {
        let response = render_spa(
            &Method::GET,
            &Uri::from_static("/assets/missing.js"),
            fake_lookup,
        );
        let (status, headers, body) = response_parts(response).await;

        assert_eq!(status, StatusCode::NOT_FOUND);
        assert_eq!(headers[CONTENT_TYPE], "application/json");
        let json: serde_json::Value = serde_json::from_slice(&body).expect("JSON body");
        assert_eq!(json["error"]["code"], "not_found");
    }

    #[tokio::test]
    async fn unknown_api_routes_keep_json_404_without_spa_fallback() {
        for path in ["/api", "/api/v1/unknown", "/api/v1/projects/unknown/extra"] {
            let response = render_spa(&Method::GET, &Uri::from_static(path), fake_lookup);
            let (status, headers, body) = response_parts(response).await;

            assert_eq!(status, StatusCode::NOT_FOUND, "path: {path}");
            assert_eq!(headers[CONTENT_TYPE], "application/json", "path: {path}");
            let json: serde_json::Value =
                serde_json::from_slice(&body).expect("API error body should be JSON");
            assert_eq!(json["error"]["code"], "not_found", "path: {path}");
        }
    }

    #[tokio::test]
    async fn missing_frontend_assets_return_generic_503() {
        for path in ["/", "/projects/core-api"] {
            let response = render_spa(&Method::GET, &Uri::from_static(path), |_| None);
            let (status, headers, body) = response_parts(response).await;

            assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "path: {path}");
            assert_eq!(headers[CONTENT_TYPE], "application/json", "path: {path}");
            let json: serde_json::Value =
                serde_json::from_slice(&body).expect("error body should be JSON");
            assert_eq!(json["error"]["code"], "service_unavailable");
            assert_eq!(json["error"]["message"], "service unavailable");
        }
    }

    #[tokio::test]
    async fn head_request_returns_headers_without_body() {
        let response = render_spa(
            &Method::HEAD,
            &Uri::from_static("/assets/index-abc123.js"),
            fake_lookup,
        );
        let (status, headers, body) = response_parts(response).await;

        assert_eq!(status, StatusCode::OK);
        assert!(body.is_empty());
        assert_eq!(headers[CONTENT_LENGTH], JS_BODY.len().to_string().as_str());
        assert_eq!(headers[CONTENT_TYPE], "text/javascript; charset=utf-8");
    }

    #[tokio::test]
    async fn non_get_methods_are_rejected_with_allow_header() {
        let response = render_spa(
            &Method::POST,
            &Uri::from_static("/projects/core-api"),
            fake_lookup,
        );
        let (status, headers, _) = response_parts(response).await;

        assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
        assert_eq!(headers[ALLOW], "GET, HEAD");
    }

    #[tokio::test]
    async fn traversal_paths_are_rejected_without_lookup() {
        for path in [
            "/assets/../Cargo.toml",
            "/assets//index.js",
            "/assets/./index.js",
        ] {
            let response = render_spa(&Method::GET, &Uri::from_static(path), |_| {
                Some(b"must not be served".to_vec())
            });
            let (status, headers, _) = response_parts(response).await;

            assert_eq!(status, StatusCode::NOT_FOUND, "path: {path}");
            assert_eq!(headers[CONTENT_TYPE], "application/json", "path: {path}");
        }
    }
}
