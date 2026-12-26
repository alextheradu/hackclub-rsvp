import type { Metadata } from "next";
import { Grandstander } from "next/font/google";
import Image from "next/image";
import HackClubBanner from "@/components/HackClubBanner";
import { rootDomain } from "@/lib/domain";
import { homePreviewUrl } from "@/lib/link-preview";
import { Hero } from "./_landing/Hero";
import styles from "./page.module.css";

// Orpheus's own voice: the numbers and the speech bubble.
const orpheus = Grandstander({
  subsets: ["latin"],
  variable: "--font-orpheus",
});

export const metadata: Metadata = {
  openGraph: {
    title: "hackclub.rsvp",
    description: "One RSVP app for Hack Club events and YSWS programs.",
    url: `https://${rootDomain()}`,
    type: "website",
    images: [homePreviewUrl()],
  },
  twitter: { card: "summary_large_image", images: [homePreviewUrl()] },
};

export default function Home() {
  return (
    <div className={`${styles.page} ${orpheus.variable}`} data-no-overscroll>
      <HackClubBanner />
      <header className={styles.top}>
        <nav className={styles.wrap} aria-label="Main">
          <a href="/docs">Docs</a>
          <a href="/login">Sign in</a>
        </nav>
      </header>
      <main className={styles.main}>
        <Hero>
          <h1>RSVPs for Hack Club events</h1>
          <div>
            <p>
              Make a page and share the link. When someone cancels, the next in
              line gets the spot.
            </p>
            <div className={styles.actions}>
              <a className={styles.primary} href="/login">
                <Image
                  src="/hackclub-mark.svg"
                  alt=""
                  width={13}
                  height={21}
                  unoptimized
                />
                Sign in with Hack Club
              </a>
              <a className={styles.secondary} href="/docs">
                Read the docs
              </a>
            </div>
          </div>
        </Hero>
      </main>
      <footer className={`${styles.wrap} ${styles.footer}`}>
        Made by{" "}
        <a
          href="https://alexradu.co/"
          target="_blank"
          rel="noopener noreferrer"
        >
          Alex Radu
        </a>
        , sponsored by{" "}
        <a
          href="https://www.antonioarcher.com/"
          target="_blank"
          rel="noopener noreferrer"
        >
          Antonio Archer
        </a>
      </footer>
    </div>
  );
}
