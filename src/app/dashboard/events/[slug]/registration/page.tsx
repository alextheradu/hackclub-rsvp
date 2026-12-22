import type { Metadata } from "next";
import { Suspense } from "react";
import { eventFormValues } from "@/lib/event-form";
import { canHaveSubRsvps } from "@/lib/events";
import { isOpenEnded } from "@/lib/rsvp-window";
import { eventKey } from "@/lib/slug";
import { FormRow } from "../../_components/FormRow";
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
      <p className={styles.notice}>Cancelled, so RSVPs are closed for good.</p>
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
            "rsvpsOpenLocal",
            "rsvpsCloseLocal",
            "requiresVerification",
            ...(program ? ["subsRequireParent"] : []),
          ]}
        >
          <FormRow label="Capacity" htmlFor="capacity">
            <input
              id="capacity"
              name="capacity"
              type="number"
              inputMode="numeric"
              min={1}
              max={100000}
              className={`${form.input} ${form.short}`}
              defaultValue={values.capacity}
              placeholder="No limit"
            />
          </FormRow>
          <FormRow
            label="RSVPs open"
            htmlFor="rsvpsOpenLocal"
            hint={`In the event's timezone, ${event.timezone}. Leave it empty to open as soon as you publish.`}
          >
            <input
              id="rsvpsOpenLocal"
              name="rsvpsOpenLocal"
              type="datetime-local"
              className={`${form.input} ${form.medium}`}
              defaultValue={values.rsvpsOpenLocal}
            />
          </FormRow>
          <FormRow
            label="RSVPs close"
            htmlFor="rsvpsCloseLocal"
            hint={
              isOpenEnded(event)
                ? "Leave it empty to stay open until the program has an end date."
                : `Leave it empty to close when the event ${event.endsAt ? "ends" : "starts"}.`
            }
          >
            <input
              id="rsvpsCloseLocal"
              name="rsvpsCloseLocal"
              type="datetime-local"
              className={`${form.input} ${form.medium}`}
              defaultValue={values.rsvpsCloseLocal}
            />
          </FormRow>
          <FormRow
            label="Verified only"
            htmlFor="requiresVerification"
            hint="Only people Hack Club has verified can RSVP."
            inline
          >
            <input
              id="requiresVerification"
              type="checkbox"
              role="switch"
              name="requiresVerification"
              className={form.switch}
              defaultChecked={values.requiresVerification === "on"}
            />
          </FormRow>
          {program && (
            <FormRow
              label="RSVP to the program first"
              htmlFor="subsRequireParent"
              hint="Its events only take people going to this program. Leaving the program cancels those RSVPs."
              inline
            >
              <input
                id="subsRequireParent"
                type="checkbox"
                role="switch"
                name="subsRequireParent"
                className={form.switch}
                defaultChecked={values.subsRequireParent === "on"}
              />
            </FormRow>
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
        <EventSettingsForm
          slug={key}
          fields={["slackChannel", "feedbackEnabled"]}
        >
          <FormRow
            label="Slack channel"
            htmlFor="slackChannel"
            hint="Everyone going gets invited. For a private channel, add the RSVP bot to it first."
          >
            <input
              id="slackChannel"
              name="slackChannel"
              className={form.input}
              defaultValue={values.slackChannel}
              placeholder="https://hackclub.slack.com/archives/C0123ABCD"
              autoComplete="off"
              spellCheck={false}
            />
          </FormRow>
          <FormRow
            label="Ask for feedback"
            htmlFor="feedbackEnabled"
            hint="When it ends, people who went get a 1–5 rating form by email and Slack."
            inline
          >
            <input
              id="feedbackEnabled"
              type="checkbox"
              role="switch"
              name="feedbackEnabled"
              className={form.switch}
              defaultChecked={values.feedbackEnabled === "on"}
            />
          </FormRow>
        </EventSettingsForm>
        {event.slackChannelId && (
          <div className={form.group}>
            <FormRow
              label="Slack invites"
              hint="Invites everyone going again and retries any that failed."
            >
              <ReinviteChannelButton slug={key} />
            </FormRow>
          </div>
        )}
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
