import { connection } from "next/server";
import { q, sql } from "@/lib/db";

const HEADERS = { "Cache-Control": "no-store" };
// ["CMD-SHELL", "wget -q -O /dev/null http://127.0.0.1:3000/api/health || exit 1"]
// geeked vs locked in
export async function GET() {
  await connection();
  try {
    await q().exec(sql`SELECT 1`);
    return Response.json({ status: "ok" }, { headers: HEADERS });
  } catch (error) {
    console.error(
      "health: database check failed:",
      error instanceof Error ? error.message : "unknown error",
    );
    return Response.json(
      { status: "error" },
      { status: 503, headers: HEADERS },
    );
  }
}
