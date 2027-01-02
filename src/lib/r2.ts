import { AwsClient } from "aws4fetch";

const TIMEOUT_MS = 15_000;
const KEY = /^[a-z0-9][a-z0-9/._-]{0,200}$/;

export type StoredObject = { bytes: Uint8Array; contentType: string };

export type ObjectStorage = {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<StoredObject | null>;
  delete(key: string): Promise<void>;
};

export type R2Config = {
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  fetch?: typeof fetch;
};

export function createR2(config: R2Config): ObjectStorage {
  const client = new AwsClient({
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    service: "s3",
    region: "auto",
  });
  const send = config.fetch ?? fetch;

  async function request(key: string, init: RequestInit): Promise<Response> {
    if (!KEY.test(key) || key.includes("..")) {
      throw new Error("r2: invalid object key");
    }
    const url = `${config.endpoint}/${config.bucket}/${key}`;
    const signed = await client.sign(url, init);
    // Not send(signed): Next's fetch drops a Request's Content-Length, and R2
    // refuses an upload without one.
    return send(signed.url, {
      method: signed.method,
      headers: signed.headers,
      body: init.body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  }

  // Status only: R2's error body can echo request details.
  const fail = (action: string, res: Response) =>
    new Error(`r2: ${action} failed with ${res.status}`);

  return {
    async put(key, bytes, contentType) {
      const res = await request(key, {
        method: "PUT",
        headers: { "Content-Type": contentType },
        body: bytes as BodyInit,
      });
      if (!res.ok) throw fail("put", res);
    },
    async get(key) {
      const res = await request(key, { method: "GET" });
      if (res.status === 404) return null;
      if (!res.ok) throw fail("get", res);
      return {
        bytes: new Uint8Array(await res.arrayBuffer()),
        contentType:
          res.headers.get("content-type") ?? "application/octet-stream",
      };
    },
    async delete(key) {
      const res = await request(key, { method: "DELETE" });
      if (!res.ok && res.status !== 404) throw fail("delete", res);
    },
  };
}

// Null when R2 isn't configured, so the rest of the app runs without it.
export function r2FromEnv(): ObjectStorage | null {
  const endpoint = process.env.R2_ENDPOINT?.trim().replace(/\/+$/, "");
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  const bucket = process.env.R2_BUCKET?.trim();
  if (!endpoint || !accessKeyId || !secretAccessKey || !bucket) return null;
  // Credentials must never travel over plain http.
  if (!endpoint.startsWith("https://")) {
    console.warn(
      "r2: R2_ENDPOINT must start with https://, logo uploads are off",
    );
    return null;
  }
  return createR2({ endpoint, accessKeyId, secretAccessKey, bucket });
}
