import { describe, expect, it } from "vitest";
import { encodeBasicAuthorization } from "./basic";

describe("encodeBasicAuthorization", () => {
  it("encodes ASCII credentials with the Basic scheme", () => {
    expect(encodeBasicAuthorization("admin", "p4ss:word")).toBe(
      "Basic YWRtaW46cDRzczp3b3Jk",
    );
  });

  it("encodes UTF-8 credentials", () => {
    expect(encodeBasicAuthorization("admin", "é")).toBe("Basic YWRtaW46w6k=");
  });
});
