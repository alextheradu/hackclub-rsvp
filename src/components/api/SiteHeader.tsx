import Image from "next/image";
import Link from "next/link";
import styles from "@/app/docs/page.module.css";

// The bar over /docs.
export function SiteHeader() {
  return (
    <header className={styles.top}>
      <div className={styles.topInner}>
        <Link href="/" className={styles.brand}>
          <Image
            src="/icon-rounded.svg"
            alt=""
            width={24}
            height={24}
            unoptimized
          />
          <span>
            hackclub<span>.rsvp</span>
          </span>
        </Link>
        <nav className={styles.topLinks} aria-label="Site">
          <a href="/api/v1/openapi.json" className={styles.topLink}>
            OpenAPI
          </a>
          <a href="/dashboard" className={styles.topLink}>
            Dashboard
          </a>
        </nav>
      </div>
    </header>
  );
}
