import { openApiDocument } from "@/lib/api/openapi";

// Public and the same for everyone, so tools can load it from a browser.
export function GET() {
  return Response.json(openApiDocument, {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=300",
    },
  });
}
