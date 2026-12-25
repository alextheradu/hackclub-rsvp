import Link from "next/link";
import styles from "@/app/docs/page.module.css";

// The bar over /docs.
export function SiteHeader() {
  return (
    <header className={styles.top}>
      <div className={styles.topInner}>
        <Link href="/" className={styles.brand}>
          hackclub<span>.rsvp</span>
        </Link>
        <nav className={styles.topLinks} aria-label="Site">
          <a href="/api/v1/openapi.json" className={styles.topLink}>
            OpenAPI
          </a>
          <a href="/api/v1/feed.xml" className={styles.topLink}>
            RSS
          </a>
          <a href="/dashboard" className={styles.topLink}>
            Dashboard
          </a>
        </nav>
      </div>
    </header>
  );
}
