import { afterEach, describe, expect, it, vi } from "vitest";
import { createR2, r2FromEnv } from "@/lib/r2";

const SECRET = "super-secret-value";

function r2(answer: (req: Request) => Response) {
  const seen: Request[] = [];
  const storage = createR2({
    endpoint: "https://acct123.r2.cloudflarestorage.com",
    accessKeyId: "AKID",
    secretAccessKey: SECRET,
    bucket: "logos-bucket",
    fetch: (async (input: RequestInfo | URL) => {
      const req = input as Request;
      seen.push(req);
      return answer(req);
    }) as typeof fetch,
  });
  return { storage, seen };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("createR2", () => {
  it("PUTs a signed request to the bucket's S3 endpoint", async () => {
    const { storage, seen } = r2(() => new Response(null, { status: 200 }));
    await storage.put(
      "logos/1/abc.png",
      Uint8Array.from([1, 2, 3]),
      "image/png",
    );

    const [req] = seen;
    expect(req.method).toBe("PUT");
    expect(req.url).toBe(
      "https://acct123.r2.cloudflarestorage.com/logos-bucket/logos/1/abc.png",
    );
    expect(req.headers.get("content-type")).toBe("image/png");
    expect(req.headers.get("authorization")).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKID\/\d{8}\/auto\/s3\/aws4_request/,
    );
    expect(req.headers.get("authorization")).not.toContain(SECRET);
    expect(new Uint8Array(await req.arrayBuffer())).toEqual(
      Uint8Array.from([1, 2, 3]),
    );
  });

  it("reads an object, and returns null for one that isn't there", async () => {
    const found = r2(
      () =>
        new Response(Uint8Array.from([9, 8]), {
          headers: { "content-type": "image/webp" },
        }),
    );
    expect(await found.storage.get("logos/1/abc.webp")).toEqual({
      bytes: Uint8Array.from([9, 8]),
      contentType: "image/webp",
    });
    const missing = r2(() => new Response("no", { status: 404 }));
    expect(await missing.storage.get("logos/1/abc.webp")).toBeNull();
  });

  it("treats deleting a missing object as done", async () => {
    await r2(() => new Response(null, { status: 204 })).storage.delete(
      "a/b.png",
    );
    await r2(() => new Response(null, { status: 404 })).storage.delete(
      "a/b.png",
    );
  });

  it("throws on failures, naming only the status", async () => {
    const { storage } = r2(
      () => new Response(`<Error>${SECRET}</Error>`, { status: 403 }),
    );
    for (const call of [
      () => storage.put("a/b.png", new Uint8Array(1), "image/png"),
      () => storage.get("a/b.png"),
      () => storage.delete("a/b.png"),
    ]) {
      const error = await call().catch((e: Error) => e);
      expect((error as Error).message).toMatch(/^r2: \w+ failed with 403$/);
    }
  });

  it("refuses keys that could leave the bucket path", async () => {
    const { storage, seen } = r2(() => new Response(null));
    for (const key of [
      "../other/x.png",
      "a/../../x.png",
      "/x.png",
      "a b.png",
      "",
    ]) {
      await expect(storage.get(key)).rejects.toThrow(/invalid object key/);
    }
    expect(seen).toHaveLength(0);
  });
});

describe("r2FromEnv", () => {
  it("is null until all four variables are set, and for a non-https endpoint", () => {
    vi.stubEnv("R2_ENDPOINT", "https://acct.r2.cloudflarestorage.com/");
    vi.stubEnv("R2_ACCESS_KEY_ID", "id");
    vi.stubEnv("R2_SECRET_ACCESS_KEY", "secret");
    vi.stubEnv("R2_BUCKET", "");
    expect(r2FromEnv()).toBeNull();
    vi.stubEnv("R2_BUCKET", "bucket");
    expect(r2FromEnv()).not.toBeNull();
    vi.stubEnv("R2_ENDPOINT", "http://acct.r2.cloudflarestorage.com");
    expect(r2FromEnv()).toBeNull();
  });
});
