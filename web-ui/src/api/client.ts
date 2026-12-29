import type {
  ProjectDetail,
  ProjectHistoryQuery,
  ProjectListItem,
  ProjectResponse,
  QualityGate,
  QualityGatePayload,
  ScanDetail,
  SourceResponse,
  UpdateProjectPayload,
} from "./types";

export interface ApiClientOptions {
  baseUrl?: string;
  authorization?: string | null;
  fetchImpl?: typeof fetch;
}

interface RequestOptions extends Omit<RequestInit, "body"> {
  body?: unknown;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

function errorFromPayload(
  status: number,
  payload: unknown,
): { code: string; message: string } {
  if (typeof payload === "object" && payload !== null && "error" in payload) {
    const error = (payload as { error?: unknown }).error;
    if (typeof error === "object" && error !== null) {
      const code =
        "code" in error && typeof error.code === "string"
          ? error.code
          : "http_error";
      const message =
        "message" in error && typeof error.message === "string"
          ? error.message
          : "HTTP " + status;
      return { code, message };
    }
  }
  return { code: "http_error", message: "HTTP " + status };
}

export class FerrumqApi {
  private readonly baseUrl: string;
  private readonly authorization: string | null;
  private readonly fetchImpl: typeof fetch;

  constructor(options: ApiClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? "").replace(/\/$/, "");
    this.authorization = options.authorization ?? null;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  private async request<T>(path: string, init: RequestOptions = {}): Promise<T> {
    const { body, headers: initialHeaders, ...rest } = init;
    const headers = new Headers(initialHeaders);
    headers.set("Accept", "application/json");
    if (this.authorization) {
      headers.set("Authorization", this.authorization);
    }

    let serializedBody: BodyInit | undefined;
    if (body !== undefined) {
      headers.set("Content-Type", "application/json");
      serializedBody = JSON.stringify(body);
    }

    const response = await this.fetchImpl(this.baseUrl + path, {
      ...rest,
      headers,
      body: serializedBody,
    });
    const text = response.status === 204 ? "" : await response.text();
    let payload: unknown = undefined;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = null;
      }
    }

    if (!response.ok) {
      const details = errorFromPayload(response.status, payload);
      throw new ApiError(response.status, details.code, details.message);
    }

    return payload as T;
  }

  listProjects(): Promise<ProjectListItem[]> {
    return this.request("/api/v1/projects");
  }

  getProject(
    slug: string,
    query: ProjectHistoryQuery = {},
  ): Promise<ProjectDetail> {
    const params = new URLSearchParams();
    if (query.branch?.trim()) {
      params.set("branch", query.branch.trim());
    }
    if (query.pullRequestId?.trim()) {
      params.set("pullRequestId", query.pullRequestId.trim());
    }
    if (query.limit !== undefined) {
      params.set("limit", String(query.limit));
    }
    if (query.offset !== undefined) {
      params.set("offset", String(query.offset));
    }
    const queryString = params.toString();
    return this.request(
      "/api/v1/projects/" +
        encodeURIComponent(slug) +
        (queryString ? "?" + queryString : ""),
    );
  }

  getScan(scanId: string): Promise<ScanDetail> {
    return this.request("/api/v1/scans/" + encodeURIComponent(scanId));
  }

  listQualityGates(): Promise<QualityGate[]> {
    return this.request("/api/v1/admin/quality-gates");
  }

  createQualityGate(payload: QualityGatePayload): Promise<QualityGate> {
    return this.request("/api/v1/admin/quality-gates", {
      method: "POST",
      body: payload,
    });
  }

  updateQualityGate(
    gateId: string,
    payload: QualityGatePayload,
  ): Promise<QualityGate> {
    return this.request(
      "/api/v1/admin/quality-gates/" + encodeURIComponent(gateId),
      {
        method: "PUT",
        body: payload,
      },
    );
  }

  deleteQualityGate(gateId: string): Promise<void> {
    return this.request(
      "/api/v1/admin/quality-gates/" + encodeURIComponent(gateId),
      { method: "DELETE" },
    );
  }

  updateProject(
    slug: string,
    payload: UpdateProjectPayload,
  ): Promise<ProjectResponse> {
    return this.request("/api/v1/admin/projects/" + encodeURIComponent(slug), {
      method: "PATCH",
      body: payload,
    });
  }

  deleteProject(slug: string): Promise<void> {
    return this.request("/api/v1/admin/projects/" + encodeURIComponent(slug), {
      method: "DELETE",
    });
  }

  getSource(scanId: string, filePath: string): Promise<SourceResponse> {
    const params = new URLSearchParams({ scanId, filePath });
    return this.request("/api/v1/source?" + params.toString());
  }
}
