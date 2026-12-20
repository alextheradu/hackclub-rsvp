import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Hint } from "@/components/Hint";
import { listApiKeys } from "@/lib/api-keys";
import { rootDomain } from "@/lib/domain";
import { getEventDomain } from "@/lib/domains";
import { eventFormValues } from "@/lib/event-form";
import { canHaveSubRsvps } from "@/lib/events";
import { eventKey } from "@/lib/slug";
import { listWebhooks } from "@/lib/webhooks";
import { ApiKeys } from "../ApiKeys";
import { BroadcastForm } from "../BroadcastForm";
import { CancelEventButton } from "../CancelEventButton";
import { DomainSettings } from "../DomainSettings";
import { QuestionsEditor } from "../QuestionsEditor";
import { ReinviteChannelButton } from "../ReinviteChannelButton";
import { ShareLink } from "../ShareLink";
import { Webhooks } from "../Webhooks";
import { EditEventForm } from "../_components/EditEventForm";
import { getEventCounts, getManagedEvent } from "../data";
import dash from "../../../page.module.css";
import styles from "../settings.module.css";

type Props = PageProps<"/dashboard/events/[slug]/settings">;

export const metadata: Metadata = { title: "Settings" };

function SettingsSkeleton() {
  return (
    <div className={styles.settings} aria-hidden="true">
      <div className={styles.section}>
        <div>
          <span
            className={`${dash.skeleton} ${dash.skeletonLine}`}
            style={{ width: 80 }}
          />
          <span className={`${dash.skeleton} ${dash.skeletonLineShort}`} />
        </div>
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
  // A sub-RSVP has no custom domain, embed, API keys or webhooks of its own.
  const top = event.parentSlug === null;
  const [counts, apiKeys, webhooks, domain] = await Promise.all([
    getEventCounts(event.id),
    listApiKeys(user.id, event.id),
    listWebhooks(user.id, event.id),
    getEventDomain(event.id),
  ]);

  return (
    <div className={styles.settings}>
      <section className={styles.section} aria-labelledby="details-heading">
        <h2 id="details-heading" className={styles.sectionTitle}>
          Details
        </h2>
        {event.cancelled ? (
          <p className={styles.notice}>
            Cancelled events can&apos;t be edited.
          </p>
        ) : (
          <EditEventForm
            slug={eventKey(event)}
            kind={event.kind}
            initial={eventFormValues(event)}
            canHaveSubRsvps={canHaveSubRsvps(event)}
          />
        )}
      </section>

      {!event.cancelled && (
        <section className={styles.section} aria-labelledby="questions-heading">
          <div className={styles.sectionHead}>
            <h2 id="questions-heading" className={styles.sectionTitle}>
              RSVP questions
            </h2>
            <Hint>Editing a question keeps the answers people already gave.</Hint>
          </div>
          <QuestionsEditor slug={eventKey(event)} initial={event.questions} />
        </section>
      )}

      {!event.cancelled && (
        <section className={styles.section} aria-labelledby="broadcast-heading">
          <div className={styles.sectionHead}>
            <h2 id="broadcast-heading" className={styles.sectionTitle}>
              Message attendees
            </h2>
            <Hint>
              Email and Slack DM to everyone going or waitlisted, minus anyone
              who muted the event. Up to 3 a day.
            </Hint>
          </div>
          <BroadcastForm
            slug={eventKey(event)}
            recipients={counts.confirmedCount + counts.waitlistedCount}
          />
        </section>
      )}

      {event.slackChannelId && !event.cancelled && (
        <section className={styles.section} aria-labelledby="slack-heading">
          <div className={styles.sectionHead}>
            <h2 id="slack-heading" className={styles.sectionTitle}>
              Slack channel
            </h2>
            <Hint>Also retries invites that failed.</Hint>
          </div>
          <ReinviteChannelButton slug={eventKey(event)} />
        </section>
      )}

      {top && (
        <section className={styles.section} aria-labelledby="domain-heading">
          <div className={styles.sectionHead}>
            <h2 id="domain-heading" className={styles.sectionTitle}>
              Custom domain
            </h2>
            <Hint>
              Serve this event from a subdomain you own. Lasts 90 days; the{" "}
              {rootDomain()} link keeps working either way.
            </Hint>
          </div>
          <DomainSettings
            slug={eventKey(event)}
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
        </section>
      )}

      {top && !event.cancelled && (
        <section className={styles.section} aria-labelledby="embed-heading">
          <div className={styles.sectionHead}>
            <h2 id="embed-heading" className={styles.sectionTitle}>
              Embed on your site
            </h2>
            <Hint>
              Paste it where the card should appear. Shows spots left and an
              RSVP button.
            </Hint>
          </div>
          <ShareLink
            url={`<script src="https://${rootDomain()}/widget.js" data-event="${event.slug}" async></script>`}
            label="Embed code"
            copyLabel="Copy code"
            openable={false}
          />
        </section>
      )}

      {top && (
        <>
          <section className={styles.section} aria-labelledby="api-heading">
            <div className={styles.sectionHead}>
              <h2 id="api-heading" className={styles.sectionTitle}>
                API keys
              </h2>
              <Hint>
                For your server only, never browser code.{" "}
                <Link href="/docs">API docs</Link>
              </Hint>
            </div>
            <ApiKeys
              slug={eventKey(event)}
              keys={(apiKeys ?? []).map((key) => ({
                id: key.id,
                name: key.name,
                prefix: key.prefix,
                lastUsed: key.lastUsedAt
                  ? key.lastUsedAt.toISOString().slice(0, 10)
                  : null,
              }))}
            />
          </section>

          <section
            className={styles.section}
            aria-labelledby="webhooks-heading"
          >
            <div className={styles.sectionHead}>
              <h2 id="webhooks-heading" className={styles.sectionTitle}>
                Webhooks
              </h2>
              <Hint>
                We POST to your server when someone RSVPs, cancels or gets off
                the waitlist, signed with a secret.{" "}
                <Link href="/docs#webhooks">How to verify it</Link>
              </Hint>
            </div>
            <Webhooks
              slug={eventKey(event)}
              hooks={(webhooks ?? []).map((hook) => ({
                id: hook.id,
                url: hook.url,
                added: hook.createdAt.toISOString().slice(0, 10),
              }))}
            />
          </section>
        </>
      )}

      <section className={styles.dangerZone} aria-labelledby="cancel-heading">
        <div>
          <h2 id="cancel-heading" className={styles.sectionTitle}>
            Cancel event
          </h2>
          {event.cancelled && (
            <p className={styles.sectionText}>Cancelled. RSVPs are closed.</p>
          )}
        </div>
        {!event.cancelled && (
          <CancelEventButton
            slug={eventKey(event)}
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
