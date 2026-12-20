import type { Metadata } from "next";
import Image from "next/image";
import styles from "./page.module.css";
import HackClubBanner from "@/components/HackClubBanner";
import SideRays from "@/components/SideRays/SideRays";
import { rootDomain } from "@/lib/domain";
import { homePreviewUrl } from "@/lib/link-preview";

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
    <div className={styles.page} data-no-overscroll>
      <HackClubBanner />
      <div className={styles.background}>
        <SideRays
          rayColor1="#ff8fa0"
          rayColor2="#ec3750"
          origin="top-left"
          speed={3.7}
          intensity={2.75}
          spread={2.65}
          density={6}
          followMouse={true}
          blend={0.43}
          sharpness={0.14}
          tilt={8}
          falloff={1.05}
          glow={2}
          saturation={1.1}
          mouseInfluence={0.59}
        />
      </div>
      <div className={styles.scrim} />

      {/* <header className={styles.header}>
        <span className={styles.brand}>
          hackclub<span>.rsvp</span>
        </span>
      </header> */}
      <main className={styles.hero}>
        <h1 className={styles.title}>
          One RSVP for every <em>Hack Club</em> event.
        </h1>
        <a className={styles.cta} href="/login">
          <Image
            className={styles.ctaIcon}
            src="/hackclub-mark.svg"
            alt=""
            width={14}
            height={23}
            unoptimized
          />
          Sign in with Hack Club
        </a>
      </main>
      <footer className={styles.footer}>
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
