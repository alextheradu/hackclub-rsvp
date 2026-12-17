import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/health/route";
import { closePool, getPool } from "@/lib/db";

// connection() only exists inside a running Next request.
vi.mock("next/server", () => ({ connection: async () => {} }));

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await closePool();
});

describe("GET /api/health", () => {
  it("is 200 when the database answers", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("is 503, with no details, when the database doesn't", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(getPool(), "query").mockRejectedValue(
      new Error("connect ECONNREFUSED postgres://user:pass@db"),
    );
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.text()).toBe('{"status":"error"}');
  });
});
