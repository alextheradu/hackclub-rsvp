import { describe, expect, it } from "vitest";
import { ENDPOINTS } from "@/lib/api/endpoints";
import { openApiDocument } from "@/lib/api/openapi";

type Operation = { security?: object[]; responses: Record<string, unknown> };

const operations = Object.entries(openApiDocument.paths).flatMap(
  ([path, item]) =>
    Object.entries(item)
      .filter(([name]) => name !== "parameters")
      .map(([method, operation]) => ({
        name: `${method.toUpperCase()} ${path}`,
        operation: operation as Operation,
      })),
);

describe("openApiDocument", () => {
  it("has the same endpoints as the docs", () => {
    expect(operations.map(({ name }) => name).sort()).toEqual(
      ENDPOINTS.map(({ method, path }) => `${method} ${path}`).sort(),
    );
  });

  it("asks for a key wherever the docs say one is needed", () => {
    for (const { method, path, auth } of ENDPOINTS) {
      const found = operations.find(({ name }) => name === `${method} ${path}`);
      const open = Boolean(
        found?.operation.security?.some(
          (scheme) => Object.keys(scheme).length === 0,
        ),
      );
      expect(open, path).toBe(auth === "None");
    }
  });

  it("only points at parts that exist", () => {
    const text = JSON.stringify(openApiDocument);
    const refs = [...text.matchAll(/"\$ref":"#\/components\/(\w+)\/(\w+)"/g)];
    expect(refs.length).toBeGreaterThan(0);
    for (const [, kind, name] of refs) {
      const parts = openApiDocument.components as Record<string, object>;
      expect(parts[kind], `${kind}/${name}`).toHaveProperty(name);
    }
  });
});
