import type { Metadata } from "next";
import Image from "next/image";
import { preload } from "react-dom";
import buttons from "@/components/buttons.module.css";
import HackClubBanner from "@/components/HackClubBanner";
import { rootDomain } from "@/lib/domain";
import { homePreviewUrl } from "@/lib/link-preview";
import { Hero } from "./_landing/Hero";
import styles from "./page.module.css";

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
  preload("https://assets.hackclub.com/fonts/Phantom_Sans_0.7/Bold.woff2", {
    as: "font",
    type: "font/woff2",
    crossOrigin: "anonymous",
  });
  // The hero's script asks for it too, but only once it runs.
  preload("/orpheus-watching.png", { as: "image", fetchPriority: "high" });
  return (
    <div className={styles.page} data-no-overscroll>
      <HackClubBanner />
      <header className={styles.top}>
        <nav className={styles.wrap} aria-label="Main">
          <a href="/events">Events</a>
          <a href="/docs">Docs</a>
          <a href="/login">Sign in</a>
        </nav>
      </header>
      <main className={styles.main}>
        <Hero>
          <h1>RSVPs for Hack&nbsp;Club events</h1>
          <p>
            Make a page and share the link. When someone cancels, the next in
            line gets the spot.
          </p>
          <a
            className={`${buttons.btn} ${buttons.primary} ${styles.cta}`}
            href="/login"
          >
            <Image
              src="/hackclub-mark.svg"
              alt=""
              width={13}
              height={21}
              unoptimized
            />
            Sign in with Hack Club
          </a>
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
