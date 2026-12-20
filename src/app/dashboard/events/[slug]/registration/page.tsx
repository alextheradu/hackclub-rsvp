import type { Metadata } from "next";
import { Suspense } from "react";
import { Hint } from "@/components/Hint";
import { eventFormValues } from "@/lib/event-form";
import { canHaveSubRsvps } from "@/lib/events";
import { eventKey } from "@/lib/slug";
import form from "../../_components/form.module.css";
import { QuestionsEditor } from "../QuestionsEditor";
import { ReinviteChannelButton } from "../ReinviteChannelButton";
import { EventSettingsForm } from "../_components/EventSettingsForm";
import { SettingsSection } from "../_components/SettingsSection";
import { getManagedEvent } from "../data";
import dash from "../../../page.module.css";
import styles from "../settings.module.css";

type Props = PageProps<"/dashboard/events/[slug]/registration">;

export const metadata: Metadata = { title: "Registration" };

function RegistrationSkeleton() {
  return (
    <div className={styles.settings} aria-hidden="true">
      <div className={styles.section}>
        <span
          className={`${dash.skeleton} ${dash.skeletonLine}`}
          style={{ width: 120 }}
        />
        <div className={styles.skeletonFields}>
          {Array.from({ length: 3 }, (_, i) => (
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

async function Registration({ params }: Pick<Props, "params">) {
  const { slug } = await params;
  const { event } = await getManagedEvent(slug);
  const key = eventKey(event);
  const values = eventFormValues(event);

  if (event.cancelled) {
    return (
      <p className={styles.notice}>
        Cancelled, so RSVPs are closed for good.
      </p>
    );
  }

  const program = canHaveSubRsvps(event);

  return (
    <div className={styles.settings}>
      <SettingsSection
        id="who-heading"
        title="Who can RSVP"
        description="When it's full, new RSVPs join a waitlist and move up on their own as spots open."
      >
        <EventSettingsForm
          slug={key}
          fields={[
            "capacity",
            "requiresVerification",
            ...(program ? ["subsRequireParent"] : []),
          ]}
        >
          <div className={form.field}>
            <label className={form.label} htmlFor="capacity">
              Capacity <span className={form.optional}>optional</span>
            </label>
            <input
              id="capacity"
              name="capacity"
              type="number"
              inputMode="numeric"
              min={1}
              max={100000}
              className={`${form.input} ${styles.narrowInput}`}
              defaultValue={values.capacity}
              placeholder="No limit"
            />
          </div>
          <div className={form.labelRow}>
            <label className={form.check}>
              <input
                type="checkbox"
                name="requiresVerification"
                defaultChecked={values.requiresVerification === "on"}
              />
              <span>Verified only</span>
            </label>
            <Hint>Only people Hack Club has verified can RSVP.</Hint>
          </div>
          {program && (
            <div className={form.labelRow}>
              <label className={form.check}>
                <input
                  type="checkbox"
                  name="subsRequireParent"
                  defaultChecked={values.subsRequireParent === "on"}
                />
                <span>RSVP to the program first</span>
              </label>
              <Hint>
                Its events only take people going to this program. Leaving the
                program cancels those RSVPs.
              </Hint>
            </div>
          )}
        </EventSettingsForm>
      </SettingsSection>

      <SettingsSection
        id="questions-heading"
        title="Questions"
        description="Asked when someone RSVPs. Name, email and Slack come from their Hack Club account, so skip those."
      >
        <QuestionsEditor slug={key} initial={event.questions} />
      </SettingsSection>

      <SettingsSection id="after-heading" title="After they RSVP">
        <div className={styles.stack}>
          <EventSettingsForm
            slug={key}
            fields={["slackChannel", "feedbackEnabled"]}
          >
          <div className={form.field}>
            <div className={form.labelRow}>
              <label className={form.label} htmlFor="slackChannel">
                Slack channel <span className={form.optional}>optional</span>
              </label>
              <Hint>
                Everyone going gets invited. For a private channel, add the
                RSVP bot to it first.
              </Hint>
            </div>
            <input
              id="slackChannel"
              name="slackChannel"
              className={form.input}
              defaultValue={values.slackChannel}
              placeholder="https://hackclub.slack.com/archives/C0123ABCD"
              autoComplete="off"
              spellCheck={false}
            />
          </div>
          <div className={form.labelRow}>
            <label className={form.check}>
              <input
                type="checkbox"
                name="feedbackEnabled"
                defaultChecked={values.feedbackEnabled === "on"}
              />
              <span>Ask for feedback</span>
            </label>
            <Hint>
              When it ends, people who went get a 1–5 rating form by email and
              Slack.
            </Hint>
          </div>
          </EventSettingsForm>
          {event.slackChannelId && (
            <div className={styles.inlineAction}>
              <div className={form.labelRow}>
                <span className={form.label}>Slack invites</span>
                <Hint>
                  Invites everyone going again and retries any that failed.
                </Hint>
              </div>
              <ReinviteChannelButton slug={key} />
            </div>
          )}
        </div>
      </SettingsSection>
    </div>
  );
}

export default function RegistrationPage({ params }: Props) {
  return (
    <Suspense fallback={<RegistrationSkeleton />}>
      <Registration params={params} />
    </Suspense>
  );
}
