// Cloudflare R2 over its S3-compatible API, for event logos.
//
// Checked against developers.cloudflare.com/r2/examples/aws/aws4fetch and
// /r2/api/tokens on 2026-12-16:
// - Endpoint https://<ACCOUNT_ID>.r2.cloudflarestorage.com/<bucket>/<key>.
// - Signed with SigV4, service "s3", region "auto".
// - Credentials are an R2 API token's Access Key ID and Secret Access Key;
//   "Object Read & Write" scoped to the one bucket is enough.
// The bucket stays private: the app reads objects and serves them itself.
import { AwsClient } from "aws4fetch";

const TIMEOUT_MS = 15_000;
// Keys are built by this app; anything else never reaches a URL.
const KEY = /^[a-z0-9][a-z0-9/._-]{0,200}$/;

export type StoredObject = { bytes: Uint8Array; contentType: string };

export type ObjectStorage = {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<StoredObject | null>;
  // Succeeds when the object is already gone.
  delete(key: string): Promise<void>;
};

export type R2Config = {
  accountId: string;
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
    const url = `https://${config.accountId}.r2.cloudflarestorage.com/${config.bucket}/${key}`;
    const signed = await client.sign(url, init);
    return send(signed, { signal: AbortSignal.timeout(TIMEOUT_MS) });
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
  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  const bucket = process.env.R2_BUCKET?.trim();
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) return null;
  return createR2({ accountId, accessKeyId, secretAccessKey, bucket });
}
