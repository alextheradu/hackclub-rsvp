import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Code } from "@/components/api/parts";
import buttons from "@/components/buttons.module.css";
import { mcpCommand, mcpConfig, MCP_URL } from "@/lib/api/endpoints";
import { listAccountKeys } from "@/lib/api-keys";
import { getCurrentUser } from "@/lib/auth";
import { EventListSkeleton } from "../_components/EventList";
import { TopBar, type Crumb } from "../_components/TopBar";
import { SettingsSection } from "../events/[slug]/_components/SettingsSection";
import settings from "../events/[slug]/settings.module.css";
import { FormRow } from "../events/_components/FormRow";
import form from "../events/_components/form.module.css";
import dash from "../page.module.css";
import { Keys } from "./Keys";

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
          <Link href="/docs" className={buttons.btn}>
            Docs
          </Link>
        </div>

        <div className={settings.settings}>
          <SettingsSection
            id="keys"
            title="Keys"
            description="A key works on every event you organize, now and later. One that only reads sees your events and who registered; the other can also create, edit and publish events, and add or cancel RSVPs. Keep it on your server, never in browser code."
          >
            <Suspense fallback={<EventListSkeleton tabs={false} />}>
              <YourKeys />
            </Suspense>
          </SettingsSection>

          <SettingsSection
            id="mcp"
            title="Connect an AI app"
            description={
              <>
                With MCP, an AI app can check RSVPs and run your events for you.
                Set <code>RSVP_KEY</code> to a key from above; one that only
                reads can&apos;t change anything. For another app, use{" "}
                <code>{MCP_URL}</code> and send the key as a bearer token. Apps
                that can only connect by signing in don&apos;t work yet.
              </>
            }
          >
            <Code label="Claude Code">{mcpCommand}</Code>
            <Code label="Cursor, in mcp.json">{mcpConfig}</Code>
          </SettingsSection>

          <SettingsSection
            id="feed"
            title="RSS"
            description="Follow events in a feed reader, no key needed. Feeds are public, so they never say who registered."
          >
            <div className={form.group}>
              <FormRow label="Every listed event" inline>
                <a href="/api/v1/feed.xml" className={buttons.btn}>
                  Open feed
                </a>
              </FormRow>
              <FormRow label="One event" inline>
                <Link href="/docs#feed" className={buttons.btn}>
                  How to
                </Link>
              </FormRow>
            </div>
          </SettingsSection>
        </div>
      </main>
    </div>
  );
}
