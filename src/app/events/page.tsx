import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { SiteHeader } from "@/components/api/SiteHeader";
import { DitherWord } from "@/components/dither/DitherWord";
import { rootDomain } from "@/lib/domain";
import { listPublicEvents } from "@/lib/events";
import { homePreviewUrl } from "@/lib/link-preview";
import { ListedEvents } from "./ListedEvents";
import styles from "./page.module.css";

const title = "Hack Club events";
const description = "Hack Club events and YSWS programs you can RSVP to.";

export const metadata: Metadata = {
  title: `${title} · hackclub.rsvp`,
  description,
  openGraph: {
    title,
    description,
    url: `https://${rootDomain()}/events`,
    type: "website",
    images: [homePreviewUrl()],
  },
  twitter: { card: "summary_large_image", images: [homePreviewUrl()] },
};

async function Events() {
  // What's still open depends on the clock.
  await connection();
  const now = new Date();
  return <ListedEvents events={await listPublicEvents(now)} now={now} />;
}

export default function EventsPage() {
  return (
    <div className={styles.page}>
      <SiteHeader />
      <main className={styles.main}>
        <h1 className="sr-only">{title}</h1>
        <DitherWord word="EVENTS" className={styles.big} />
        <Suspense fallback={null}>
          <Events />
        </Suspense>
      </main>
    </div>
  );
}
