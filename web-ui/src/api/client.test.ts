import { describe, expect, it, vi } from "vitest";
import { ApiError, FerrumqApi } from "./client";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("FerrumqApi", () => {
  it("sends admin authorization when listing projects", async () => {
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      jsonResponse([]),
    );
    const api = new FerrumqApi({
      authorization: "Basic YWRtaW46cGFzcw==",
      fetchImpl,
    });

    await expect(api.listProjects()).resolves.toEqual([]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("/api/v1/projects");
    const headers = new Headers(init?.headers);
    expect(headers.get("Authorization")).toBe("Basic YWRtaW46cGFzcw==");
    expect(headers.get("Accept")).toBe("application/json");
  });

  it("encodes project filters and source parameters", async () => {
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      jsonResponse({}),
    );
    const api = new FerrumqApi({ fetchImpl });

    await api.getProject("core/api", {
      branch: " feature/clean ",
      pullRequestId: "42",
      limit: 10,
      offset: 20,
    });
    await api.getSource("scan-id", "src/lib.rs");

    expect(fetchImpl.mock.calls[0][0]).toBe(
      "/api/v1/projects/core%2Fapi?branch=feature%2Fclean&pullRequestId=42&limit=10&offset=20",
    );
    expect(fetchImpl.mock.calls[1][0]).toBe(
      "/api/v1/source?scanId=scan-id&filePath=src%2Flib.rs",
    );
  });

  it("serializes JSON bodies for mutations", async () => {
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      jsonResponse({ id: "gate-1" }),
    );
    const api = new FerrumqApi({ fetchImpl });

    await api.createQualityGate({ name: "Strict", isDefault: false });

    const [, init] = fetchImpl.mock.calls[0];
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("Content-Type")).toBe(
      "application/json",
    );
    expect(init?.body).toBe(JSON.stringify({ name: "Strict", isDefault: false }));
  });

  it("maps structured API errors to ApiError", async () => {
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      jsonResponse(
        { error: { code: "bad_request", message: "invalid query" } },
        400,
      ),
    );
    const api = new FerrumqApi({ fetchImpl });

    const failure = api.getScan("missing");
    await expect(failure).rejects.toBeInstanceOf(ApiError);
    await expect(failure).rejects.toMatchObject({
      status: 400,
      code: "bad_request",
      message: "invalid query",
    });
  });

  it("accepts empty 204 delete responses", async () => {
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(null, { status: 204 }),
    );
    const api = new FerrumqApi({ fetchImpl });

    await expect(api.deleteProject("core-api")).resolves.toBeUndefined();
  });

  it("updates and deletes quality gates with encoded identifiers", async () => {
    const fetchImpl = vi
      .fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
        jsonResponse({ id: "gate/1" }),
      )
      .mockResolvedValueOnce(jsonResponse({ id: "gate/1" }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const api = new FerrumqApi({ fetchImpl });

    await expect(
      api.updateQualityGate("gate/1", {
        name: " Strict ",
        isDefault: true,
        minNewCoverage: 85,
      }),
    ).resolves.toEqual({ id: "gate/1" });
    await expect(api.deleteQualityGate("gate/1")).resolves.toBeUndefined();

    const [updateUrl, updateInit] = fetchImpl.mock.calls[0];
    expect(updateUrl).toBe("/api/v1/admin/quality-gates/gate%2F1");
    expect(updateInit?.method).toBe("PUT");
    expect(updateInit?.body).toBe(
      JSON.stringify({
        name: " Strict ",
        isDefault: true,
        minNewCoverage: 85,
      }),
    );

    const [deleteUrl, deleteInit] = fetchImpl.mock.calls[1];
    expect(deleteUrl).toBe("/api/v1/admin/quality-gates/gate%2F1");
    expect(deleteInit?.method).toBe("DELETE");
  });
});
