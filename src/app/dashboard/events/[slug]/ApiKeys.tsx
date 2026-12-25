import buttons from "@/components/buttons.module.css";
import { revokeApiKeyAction } from "./actions";
import styles from "./settings.module.css";

type Key = {
  id: number;
  name: string;
  prefix: string;
  lastUsed: string | null;
};

// Keys made for this event before keys belonged to people. They still work,
// so they can be seen and revoked here, but not made.
export function ApiKeys({ slug, keys }: { slug: string; keys: Key[] }) {
  return (
    <div className={styles.apiKeys}>
      <ul className={styles.keyList}>
        {keys.map((key) => (
          <li key={key.id} className={styles.keyRow}>
            <div className={styles.keyInfo}>
              <span className={styles.keyName}>{key.name}</span>
              <span className={styles.keyMeta}>
                <code>{key.prefix}…</code>
                {" · "}
                {key.lastUsed ? `last used ${key.lastUsed}` : "never used"}
              </span>
            </div>
            <form action={revokeApiKeyAction.bind(null, slug, key.id)}>
              <button
                type="submit"
                className={`${buttons.btn} ${buttons.ghost} ${buttons.danger}`}
                aria-label={`Revoke ${key.name}`}
              >
                Revoke
              </button>
            </form>
          </li>
        ))}
      </ul>
    </div>
  );
}
