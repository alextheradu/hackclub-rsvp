import { createHmac } from "node:crypto";
import type { LookupAddress } from "node:dns";
import { describe, expect, it } from "vitest";
import http from "node:http";
import type https from "node:https";
import type { AddressInfo } from "node:net";
import {
  httpsPost,
  isBlockedAddress,
  resolveWith,
  safeLookup,
  signWebhook,
} from "@/lib/webhook-sender";

describe("isBlockedAddress", () => {
  it("blocks loopback, private, link-local, CGNAT and multicast", () => {
    for (const ip of [
      "127.0.0.1",
      "10.1.2.3",
      "172.20.0.1",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "224.0.0.1",
      "::1",
      "::",
      "fd00::1",
      "fe80::1",
      "::ffff:10.0.0.1",
      "::ffff:127.0.0.1",
      "::ffff:a00:1",
      // Ranges that carry an IPv4 address inside the IPv6 one.
      "::10.0.0.1",
      "64:ff9b::a9fe:a9fe",
      "64:ff9b:1::a00:1",
      "2002:a00:1::1",
      "2001:0:a00:1::1",
      "not-an-ip",
    ]) {
      expect(isBlockedAddress(ip), ip).toBe(true);
    }
  });

  it("allows public addresses", () => {
    for (const ip of [
      "1.1.1.1",
      "93.184.216.34",
      "172.32.0.1",
      "2606:4700::1111",
      "2001:4860:4860::8888",
    ]) {
      expect(isBlockedAddress(ip), ip).toBe(false);
    }
  });
});

describe("signWebhook", () => {
  it("is an HMAC-SHA256 over timestamp.body that receivers can recompute", () => {
    const header = signWebhook("whsec_test", '{"a":1}', 1700000000);
    const expected = createHmac("sha256", "whsec_test")
      .update('1700000000.{"a":1}')
      .digest("hex");
    expect(header).toBe(`t=1700000000,v1=${expected}`);
    expect(signWebhook("whsec_test", '{"a":2}', 1700000000)).not.toBe(header);
  });
});

describe("resolveWith", () => {
  const none = async () => {
    throw new Error("ENODATA");
  };
  const ask = (resolver: Parameters<typeof resolveWith>[0]) =>
    new Promise<{ err: Error | null; addresses: LookupAddress[] }>((resolve) =>
      resolveWith(resolver)("example.com", (err, addresses) =>
        resolve({ err, addresses }),
      ),
    );

  it("gives both kinds of address, IPv4 first", async () => {
    const found = await ask({
      resolve4: async () => ["93.184.216.34"],
      resolve6: async () => ["2606:2800:220:1::1"],
    } as never);
    expect(found).toEqual({
      err: null,
      addresses: [
        { address: "93.184.216.34", family: 4 },
        { address: "2606:2800:220:1::1", family: 6 },
      ],
    });
  });

  it("is fine with only one kind, and fails with neither", async () => {
    const only6 = { resolve4: none, resolve6: async () => ["2606:2800::1"] };
    expect((await ask(only6 as never)).addresses).toEqual([
      { address: "2606:2800::1", family: 6 },
    ]);
    const nothing = await ask({ resolve4: none, resolve6: none } as never);
    expect(nothing.err?.message).toBe("ENODATA");
    expect(nothing.addresses).toEqual([]);
  });
});

function lookupWith(addresses: LookupAddress[], all = false) {
  const lookup = safeLookup((_host, cb) => cb(null, addresses));
  return new Promise<{ err: Error | null; address: unknown }>((resolve) =>
    lookup("example.com", { all }, (err, address) => resolve({ err, address })),
  );
}

describe("safeLookup", () => {
  it("passes public answers through, in either callback form", async () => {
    const public4 = { address: "93.184.216.34", family: 4 };
    expect(await lookupWith([public4])).toEqual({
      err: null,
      address: "93.184.216.34",
    });
    expect(await lookupWith([public4], true)).toEqual({
      err: null,
      address: [public4],
    });
  });

  it("refuses, without retrying, a host with any private answer", async () => {
    const { err } = await lookupWith([
      { address: "93.184.216.34", family: 4 },
      { address: "10.0.0.1", family: 4 },
    ]);
    expect(err?.message).toMatch(/private address/);
    expect(err).toMatchObject({ retryable: false });
    expect((await lookupWith([])).err).not.toBeNull();
  });
});

describe("httpsPost", () => {
  // The real thing against a local server: plain http, so no certificate.
  async function against(
    handler: http.RequestListener,
    onUpgrade?: (socket: import("node:stream").Duplex) => void,
  ) {
    const server = http.createServer(handler);
    if (onUpgrade) server.on("upgrade", (_req, socket) => onUpgrade(socket));
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as AddressInfo;
    const request = ((_url: string, opts: http.RequestOptions, cb: never) =>
      http.request(
        { ...opts, host: "127.0.0.1", port, lookup: undefined },
        cb,
      )) as unknown as typeof https.request;
    const started = Date.now();
    const result = await httpsPost("https://x.test", {}, "{}", request, 400)
      .then(String)
      .catch((error: Error) => error.message);
    server.closeAllConnections();
    server.close();
    return { result, ms: Date.now() - started };
  }

  it("returns the status", async () => {
    const { result } = await against((_req, res) => res.writeHead(204).end());
    expect(result).toBe("204");
  });

  it("gives up on a server that keeps dripping headers", async () => {
    const { result, ms } = await against((req) => {
      const drip = setInterval(
        () => req.socket.write("HTTP/1.1 100 Continue\r\n\r\n"),
        50,
      );
      req.socket.on("close", () => clearInterval(drip));
    });
    expect(result).toBe("timed out after 400ms");
    expect(ms).toBeLessThan(2000);
  });

  it("hangs up instead of reading a body that never ends", async () => {
    let closed: (value: string) => void;
    const hungUp = new Promise<string>((resolve) => (closed = resolve));
    const { result } = await against((_req, res) => {
      res.writeHead(200);
      const flood = setInterval(() => res.write("x".repeat(1000)), 5);
      res.on("close", () => {
        clearInterval(flood);
        closed("closed");
      });
    });
    expect(result).toBe("200");
    expect(await hungUp).toBe("closed");
  });

  it("ends when the server switches protocols", async () => {
    const { result } = await against(
      (req) =>
        void req.socket.write(
          "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: x\r\n\r\n",
        ),
    );
    expect(result).toMatch(/closed without answering|socket hang up/);
  });
});
