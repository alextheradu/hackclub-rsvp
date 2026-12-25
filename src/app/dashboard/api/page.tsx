import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Code } from "@/components/api/parts";
import { mcpCommand, mcpConfig, MCP_URL } from "@/lib/api/endpoints";
import { listAccountKeys } from "@/lib/api-keys";
import { getCurrentUser } from "@/lib/auth";
import { EventListSkeleton } from "../_components/EventList";
import { TopBar, type Crumb } from "../_components/TopBar";
import dash from "../page.module.css";
import { Keys } from "./Keys";
import styles from "./page.module.css";

export const metadata: Metadata = { title: "Developer · hackclub.rsvp" };

const CRUMBS: Crumb[] = [{ label: "Developer" }];

async function ApiTopBar() {
  const user = await getCurrentUser();
  return <TopBar user={user ?? undefined} crumbs={CRUMBS} />;
}

async function YourKeys() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?returnTo=/dashboard/api");
  const keys = await listAccountKeys(user.id);
  return (
    <Keys
      keys={keys.map((key) => ({
        id: key.id,
        name: key.name,
        prefix: key.prefix,
        readOnly: key.readOnly,
        lastUsed: key.lastUsedAt?.toISOString().slice(0, 10) ?? null,
      }))}
    />
  );
}

export default function ApiPage() {
  return (
    <div className={`${dash.page} ${dash.narrow}`}>
      <Suspense fallback={<TopBar crumbs={CRUMBS} />}>
        <ApiTopBar />
      </Suspense>
      <main id="main" className={dash.column}>
        <div className={dash.heading}>
          <h1 className={dash.title}>Developer</h1>
        </div>

        <section className={styles.section} aria-labelledby="keys">
          <h2 id="keys">Your keys</h2>
          <p>
            A key works on every event you organize, now and later. Keep it on
            your server, never in browser code. See{" "}
            <Link href="/docs">the docs</Link> for what it can do.
          </p>
          <Suspense fallback={<EventListSkeleton tabs={false} />}>
            <YourKeys />
          </Suspense>
        </section>

        <section className={styles.section} aria-labelledby="mcp">
          <h2 id="mcp">Connect an AI app</h2>
          <p>
            With MCP, an AI app can check RSVPs and run your events for you.
            Make a key for it above. With a key that only reads, it can&apos;t
            change anything.
          </p>
          <Code label="Claude Code">{mcpCommand}</Code>
          <Code label="Cursor, in mcp.json">{mcpConfig}</Code>
          <p>
            Set <code>RSVP_KEY</code> to your key first. For another app, use
            the address <code>{MCP_URL}</code> and send the key as a bearer
            token. Apps that can only connect by signing in don&apos;t work yet.
          </p>
        </section>

        <section className={styles.section} aria-labelledby="feed">
          <h2 id="feed">RSS feed</h2>
          <p>
            Follow <a href="/api/v1/feed.xml">every event</a> in a feed reader,
            or <Link href="/docs#feed">just one</Link>. No key needed. Feeds are
            public, so they never say who registered.
          </p>
        </section>
      </main>
    </div>
  );
}
