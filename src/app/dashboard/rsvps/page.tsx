import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { listMyRsvps } from "@/lib/rsvps";
import { EventListSkeleton } from "../_components/EventList";
import { TopBar, type Crumb } from "../_components/TopBar";
import styles from "../page.module.css";
import { MyRsvpsView } from "./MyRsvps";

export const metadata: Metadata = { title: "Your RSVPs · hackclub.rsvp" };

const CRUMBS: Crumb[] = [{ label: "RSVPs" }];

async function MyRsvps() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?returnTo=/dashboard/rsvps");

  return <MyRsvpsView rsvps={await listMyRsvps(user.id)} now={new Date()} />;
}

async function RsvpsTopBar() {
  const user = await getCurrentUser();
  return <TopBar user={user ?? undefined} crumbs={CRUMBS} />;
}

export default function MyRsvpsPage() {
  return (
    <div className={`${styles.page} ${styles.narrow}`}>
      <Suspense fallback={<TopBar crumbs={CRUMBS} />}>
        <RsvpsTopBar />
      </Suspense>
      <main id="main" className={styles.column}>
        <div className={styles.heading}>
          <h1 className={styles.title}>Your RSVPs</h1>
        </div>
        <Suspense fallback={<EventListSkeleton tabs={false} />}>
          <MyRsvps />
        </Suspense>
      </main>
    </div>
  );
}
