import { AsyncLocalStorage } from "node:async_hooks";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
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
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(input, init);
      seen.push(req);
      return answer(req);
    }) as typeof fetch,
  });
  return { storage, seen };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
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

  // Next rebuilds a Request passed to fetch from its body stream, which loses
  // the length, and R2 refuses an upload without one.
  it("sends Content-Length through Next's patched fetch", async () => {
    const lengths: (string | undefined)[] = [];
    const server = createServer((req, res) => {
      lengths.push(req.headers["content-length"]);
      req.resume().on("end", () => {
        res.writeHead(req.headers["content-length"] ? 200 : 411).end();
      });
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    try {
      vi.stubGlobal("AsyncLocalStorage", AsyncLocalStorage);
      // Stubbed with itself so the patch is undone after the test.
      vi.stubGlobal("fetch", fetch);
      const { patchFetch } = await import("next/dist/server/lib/patch-fetch");
      const { workAsyncStorage } =
        await import("next/dist/server/app-render/work-async-storage.external");
      const { workUnitAsyncStorage } =
        await import("next/dist/server/app-render/work-unit-async-storage.external");
      patchFetch({ workAsyncStorage, workUnitAsyncStorage });

      const storage = createR2({
        endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        accessKeyId: "AKID",
        secretAccessKey: SECRET,
        bucket: "logos-bucket",
      });
      const work = { route: "/x", page: "/x", pendingRevalidates: {} };
      await workAsyncStorage.run(work as never, () =>
        storage.put("logos/1/abc.png", new Uint8Array(5000), "image/png"),
      );
      expect(lengths).toEqual(["5000"]);
    } finally {
      server.close();
    }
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
