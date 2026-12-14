import type { Metadata } from "next";
import { Suspense } from "react";
import { FEEDBACK_COMMENT_MAX, getFeedbackContext } from "@/lib/feedback";
import { verifyFeedbackToken } from "@/lib/feedback-token";
import { FeedbackForm } from "./FeedbackForm";
import styles from "./page.module.css";

export const metadata: Metadata = {
  title: "Feedback",
  robots: { index: false, follow: false },
};

type Props = PageProps<"/feedback">;

function Dead({ text }: { text: string }) {
  return (
    <>
      <h1 className={styles.title}>Feedback</h1>
      <p className={styles.sub}>{text}</p>
    </>
  );
}

async function Feedback({ searchParams }: Pick<Props, "searchParams">) {
  const { t } = await searchParams;
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is not set");
  const rsvpId = typeof t === "string" ? verifyFeedbackToken(t, secret) : null;
  if (rsvpId === null || typeof t !== "string")
    return <Dead text="This feedback link has expired or isn't valid." />;

  const ctx = await getFeedbackContext(rsvpId);
  if (!ctx || !ctx.confirmed)
    return <Dead text="This feedback link isn't valid anymore." />;
  if (!ctx.enabled)
    return <Dead text="The organizers closed feedback for this event." />;

  return (
    <>
      <p className={styles.eyebrow}>{ctx.orgName}</p>
      <h1 className={styles.title}>{ctx.eventTitle}</h1>
      <p className={styles.sub}>
        {ctx.rating === null
          ? "Tell the organizers how it went. Takes ten seconds."
          : "You already answered. Change it if you like."}
      </p>
      <FeedbackForm
        token={t}
        rating={ctx.rating}
        comment={ctx.comment}
        maxComment={FEEDBACK_COMMENT_MAX}
      />
    </>
  );
}

export default function FeedbackPage({ searchParams }: Props) {
  return (
    <main className={styles.page}>
      <Suspense fallback={null}>
        <Feedback searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
