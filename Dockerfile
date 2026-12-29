# syntax=docker/dockerfile:1

# Frontend build stage: compile the React/Vite SPA into static assets.
FROM node:22-alpine AS frontend-builder
WORKDIR /app

COPY web-ui/package.json web-ui/package-lock.json ./
RUN npm ci

COPY web-ui/ ./
RUN npm run build

# Backend build stage: embed the built SPA into the static Rust binary.
FROM rust:1.94-alpine AS backend-builder

RUN apk add --no-cache build-base musl-dev ca-certificates
WORKDIR /app

ENV SQLX_OFFLINE=true \
    CARGO_TERM_COLOR=always

COPY Cargo.toml Cargo.lock ./
COPY src ./src
COPY --from=frontend-builder /app/dist ./web-ui/dist

RUN cargo build --release --locked --bin ferrumq

# Minimal runtime image: static musl binary, embedded SPA and trusted CA certificates.
FROM scratch

COPY --from=backend-builder /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=backend-builder /app/target/release/ferrumq /ferrumq

WORKDIR /data
ENV FERRUMQ_DATABASE_URL=sqlite:///data/ferrumq.db \
    FERRUMQ_PORT=8080
VOLUME ["/data"]
EXPOSE 8080
ENTRYPOINT ["/ferrumq"]
