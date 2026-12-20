import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Hint } from "@/components/Hint";
import { listApiKeys } from "@/lib/api-keys";
import { rootDomain } from "@/lib/domain";
import { getEventDomain } from "@/lib/domains";
import { eventFormValues } from "@/lib/event-form";
import { eventKey } from "@/lib/slug";
import { listWebhooks } from "@/lib/webhooks";
import { ApiKeys } from "../ApiKeys";
import { CancelEventButton } from "../CancelEventButton";
import { DomainSettings } from "../DomainSettings";
import { ShareLink } from "../ShareLink";
import { Webhooks } from "../Webhooks";
import { EditEventForm } from "../_components/EditEventForm";
import { SettingsSection } from "../_components/SettingsSection";
import { getEventCounts, getManagedEvent } from "../data";
import dash from "../../../page.module.css";
import styles from "../settings.module.css";

type Props = PageProps<"/dashboard/events/[slug]/settings">;

export const metadata: Metadata = { title: "Settings" };

function SettingsSkeleton() {
  return (
    <div className={styles.settings} aria-hidden="true">
      <div className={styles.section}>
        <span
          className={`${dash.skeleton} ${dash.skeletonLine}`}
          style={{ width: 80 }}
        />
        <div className={styles.skeletonFields}>
          {Array.from({ length: 5 }, (_, i) => (
            <span
              key={i}
              className={`${dash.skeleton} ${styles.skeletonInput}`}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

async function Settings({ params }: Pick<Props, "params">) {
  const { slug } = await params;
  const { user, event } = await getManagedEvent(slug);
  const key = eventKey(event);
  // A sub-RSVP has no custom domain, embed, API keys or webhooks of its own.
  const top = event.parentSlug === null;
  const [counts, apiKeys, webhooks, domain] = await Promise.all([
    getEventCounts(event.id),
    top ? listApiKeys(user.id, event.id) : null,
    top ? listWebhooks(user.id, event.id) : null,
    top ? getEventDomain(event.id) : null,
  ]);

  return (
    <div className={styles.settings}>
      <SettingsSection
        id="details-heading"
        title="Event details"
      >
        {event.cancelled ? (
          <p className={styles.notice}>
            Cancelled events can&apos;t be edited.
          </p>
        ) : (
          <EditEventForm
            slug={key}
            kind={event.kind}
            initial={eventFormValues(event)}
          />
        )}
      </SettingsSection>

      {top && (
        <section className={styles.group} aria-labelledby="integrations-heading">
          <h2 id="integrations-heading" className={styles.groupTitle}>
            Integrations
          </h2>

          <SettingsSection
            id="domain-heading"
            level={3}
            title="Custom domain"
            description={
              <>
                Serve this event from a subdomain you own, like
                rsvp.yourclub.org. Lasts 90 days; the {rootDomain()} link
                keeps working.
              </>
            }
          >
            <DomainSettings
              slug={key}
              cnameTarget={`domains.${rootDomain()}`}
              canAdd={!event.cancelled}
              domain={
                domain && {
                  host: domain.host,
                  status: domain.status,
                  failureReason: domain.failureReason,
                  expires: domain.expiresAt.toISOString().slice(0, 10),
                }
              }
            />
          </SettingsSection>

          {!event.cancelled && (
            <SettingsSection
              id="embed-heading"
              level={3}
              title="Embed"
              description="Paste this on your own site to show an RSVP card with spots left."
            >
              <ShareLink
                url={`<script src="https://${rootDomain()}/widget.js" data-event="${event.slug}" async></script>`}
                label="Embed code"
                copyLabel="Copy code"
                openable={false}
              />
            </SettingsSection>
          )}

          <SettingsSection
            id="api-heading"
            level={3}
            title="API keys"
            description={
              <>
                Let your own server read and add RSVPs. Never put a key in
                browser code. <Link href="/docs">API docs</Link>
              </>
            }
          >
            <ApiKeys
              slug={key}
              keys={(apiKeys ?? []).map((apiKey) => ({
                id: apiKey.id,
                name: apiKey.name,
                prefix: apiKey.prefix,
                lastUsed: apiKey.lastUsedAt
                  ? apiKey.lastUsedAt.toISOString().slice(0, 10)
                  : null,
              }))}
            />
          </SettingsSection>

          <SettingsSection
            id="webhooks-heading"
            level={3}
            title="Webhooks"
            description={
              <>
                We POST to your server when someone RSVPs, cancels or gets off
                the waitlist.{" "}
                <Link href="/docs#webhooks">How to verify them</Link>
              </>
            }
          >
            <Webhooks
              slug={key}
              hooks={(webhooks ?? []).map((hook) => ({
                id: hook.id,
                url: hook.url,
                added: hook.createdAt.toISOString().slice(0, 10),
              }))}
            />
          </SettingsSection>
        </section>
      )}

      <section className={styles.dangerZone} aria-labelledby="cancel-heading">
        <div>
          <div className={styles.sectionHead}>
            <h2 id="cancel-heading" className={styles.sectionTitle}>
              Cancel event
            </h2>
            {!event.cancelled && (
              <Hint>
                Closes RSVPs and emails everyone going or waitlisted. Can&apos;t
                be undone.
              </Hint>
            )}
          </div>
          {event.cancelled && (
            <p className={styles.sectionText}>Cancelled. RSVPs are closed.</p>
          )}
        </div>
        {!event.cancelled && (
          <CancelEventButton
            slug={key}
            notifyCount={counts.confirmedCount + counts.waitlistedCount}
          />
        )}
      </section>
    </div>
  );
}

export default function SettingsPage({ params }: Props) {
  return (
    <Suspense fallback={<SettingsSkeleton />}>
      <Settings params={params} />
    </Suspense>
  );
}
