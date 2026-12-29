import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import styles from "@/app/docs/page.module.css";

// The bar over /docs and /events. children are links that only one page needs.
export function SiteHeader({ children }: { children?: ReactNode }) {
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
          {children}
          <a href="/dashboard" className={styles.topLink}>
            Dashboard
          </a>
        </nav>
      </div>
    </header>
  );
}
