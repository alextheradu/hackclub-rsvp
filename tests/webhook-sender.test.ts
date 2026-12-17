import { createHmac } from "node:crypto";
import type { LookupAddress } from "node:dns";
import { describe, expect, it } from "vitest";
import {
  isBlockedAddress,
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
