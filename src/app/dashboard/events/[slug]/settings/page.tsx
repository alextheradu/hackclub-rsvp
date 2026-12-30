import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import buttons from "@/components/buttons.module.css";
import { listApiKeys } from "@/lib/api-keys";
import { rootDomain } from "@/lib/domain";
import { getEventDomain } from "@/lib/domains";
import { duplicateHref } from "@/lib/event-create";
import { eventFormValues } from "@/lib/event-form";
import { listOrganizers } from "@/lib/event-organizers";
import { eventKey } from "@/lib/slug";
import { listWebhooks } from "@/lib/webhooks";
import { FormRow } from "../../_components/FormRow";
import form from "../../_components/form.module.css";
import { ApiKeys } from "../ApiKeys";
import { CancelEventButton } from "../CancelEventButton";
import { DomainSettings } from "../DomainSettings";
import { ShareLink } from "../ShareLink";
import { Webhooks } from "../Webhooks";
import { EditEventForm } from "../_components/EditEventForm";
import { EventSettingsForm } from "../_components/EventSettingsForm";
import { SettingsSection } from "../_components/SettingsSection";
import { getEventCounts, getManagedEvent } from "../data";
import { Organizers } from "./Organizers";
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
  const [counts, organizers, apiKeys, webhooks, domain, copyHref] =
    await Promise.all([
      getEventCounts(event.id),
      listOrganizers(user.id, event.id),
      top ? listApiKeys(user.id, event.id) : null,
      top ? listWebhooks(user.id, event.id) : null,
      top ? getEventDomain(event.id) : null,
      duplicateHref(user.id, event),
    ]);

  return (
    <div className={styles.settings}>
      <SettingsSection id="details-heading" title="Event details">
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
        {top && !event.cancelled && (
          <EventSettingsForm slug={key} fields={["listed"]}>
            <FormRow
              label="Show in the public list"
              htmlFor="listed"
              hint={`Anyone can find it at ${rootDomain()}/events until RSVPs close.`}
              inline
            >
              <input
                id="listed"
                type="checkbox"
                role="switch"
                name="listed"
                className={form.switch}
                defaultChecked={event.listed}
              />
            </FormRow>
          </EventSettingsForm>
        )}
      </SettingsSection>

      {organizers && (
        <Organizers
          slug={key}
          userId={user.id}
          organizers={organizers.organizers}
          invites={organizers.invites}
          orgName={event.orgName}
          programTitle={event.parentTitle}
        />
      )}

      {/* Closed until one is in use: most events never need these. */}
      {top && (
        <details
          className={styles.group}
          open={
            domain !== null ||
            (apiKeys ?? []).length > 0 ||
            (webhooks ?? []).length > 0
          }
        >
          <summary className={styles.groupTitle}>Integrations</summary>
          {/* Spacing lives on this wrapper: a details element doesn't lay out
              its own children. */}
          <div className={`${form.group} ${styles.groupBody}`}>
            <FormRow
              label="Custom domain"
              hint={
                <>
                  A subdomain you own, like rsvp.yourclub.org. Point its CNAME
                  to <code>domains.{rootDomain()}</code>; we check every 5
                  minutes for 24 hours. Lasts 90 days, and the {rootDomain()}{" "}
                  link keeps working.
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
            </FormRow>

            {!event.cancelled && (
              <FormRow
                label="Embed"
                hint="Paste this on your own site. People RSVP there without leaving it."
              >
                <ShareLink
                  url={`<script src="https://${rootDomain()}/widget.js" data-event="${event.slug}" async></script>`}
                  label="Embed code"
                  copyLabel="Copy code"
                  openable={false}
                />
              </FormRow>
            )}

            <FormRow
              label="Developer"
              hint="Read and manage this event from your own code, or let an AI app do it."
            >
              <Link href="/dashboard/api" className={buttons.btn}>
                Get a key
              </Link>
            </FormRow>

            {(apiKeys ?? []).length > 0 && (
              <FormRow
                label="Older API keys"
                hint="These work for this event only. New keys work on all your events."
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
              </FormRow>
            )}

            <FormRow
              label="Webhooks"
              hint={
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
            </FormRow>
          </div>
        </details>
      )}

      {(copyHref || !event.cancelled) && (
        <div className={form.group}>
          {copyHref && (
            <FormRow
              label="Duplicate event"
              hint="Starts a new event with the same details, design, questions and settings. Guests, dates, the logo and the Slack channel aren't copied."
              inline
            >
              <Link href={copyHref} className={buttons.btn}>
                Duplicate
              </Link>
            </FormRow>
          )}
          {!event.cancelled && (
            <FormRow
              label="Cancel event"
              hint="Closes RSVPs and sends everyone going or waitlisted a Slack DM. Can't be undone."
              inline
            >
              <CancelEventButton
                slug={key}
                notifyCount={counts.confirmedCount + counts.waitlistedCount}
              />
            </FormRow>
          )}
        </div>
      )}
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
