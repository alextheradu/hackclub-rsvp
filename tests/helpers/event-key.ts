import { createHash, randomBytes } from "node:crypto";
import { getPool } from "@/lib/db";

// A key for one event. The app no longer makes these, but ones made before
// keys belonged to people still have to work.
export async function makeEventKey(eventId: number, createdBy: number) {
  const key = "rsvp_" + randomBytes(32).toString("base64url");
  const { rows } = await getPool().query(
    `INSERT INTO api_keys (event_id, name, key_hash, prefix, created_by)
     VALUES ($1, 'Server', $2, $3, $4) RETURNING id`,
    [
      eventId,
      createHash("sha256").update(key).digest("hex"),
      key.slice(0, 11),
      createdBy,
    ],
  );
  return { id: Number(rows[0].id), key };
}
