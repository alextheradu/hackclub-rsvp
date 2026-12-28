export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (!process.env.DATABASE_URL) return;
  const { startOutboxWorker } = await import("@/lib/outbox-worker");
  const { createSmtpTransport, smtpConfigured } = await import("@/lib/mail");
  const { emailSender } = await import("@/lib/email-sender");
  const { slackSender } = await import("@/lib/slack-sender");
  const { webhookSender } = await import("@/lib/webhook-sender");

  if (!smtpConfigured())
    console.warn("outbox: SMTP not configured, emails will wait in the queue");
  if (!process.env.SLACK_BOT_TOKEN)
    console.warn(
      "outbox: SLACK_BOT_TOKEN not configured, Slack messages will wait in the queue",
    );
  try {
    const { isOutboxChannel, requeueFailed, summarizeDeadJobs } =
      await import("@/lib/outbox");
    // One-off: set OUTBOX_RETRY_FAILED=slack (or email,slack), deploy, then
    // remove it. Lets dead jobs be retried without database access.
    const retry = (process.env.OUTBOX_RETRY_FAILED ?? "")
      .split(",")
      .map((c) => c.trim())
      .filter(isOutboxChannel);
    if (retry.length) {
      const requeued = await requeueFailed(retry);
      console.warn(
        `outbox: requeued ${requeued} failed ${retry.join("/")} jobs (OUTBOX_RETRY_FAILED is set; remove it after this deploy)`,
      );
    }
    for (const dead of await summarizeDeadJobs()) {
      console.warn(
        `outbox: ${dead.count} dead ${dead.channel}/${dead.kind}: ${dead.lastError ?? "no error recorded"}`,
      );
    }
  } catch (error) {
    console.error(
      "outbox: dead job summary failed:",
      error instanceof Error ? error.message : "unknown error",
    );
  }
  try {
    const { inviteOrganizers } = await import("@/lib/organizer-invite");
    const queued = await inviteOrganizers();
    if (queued)
      console.log(`slack: queued ${queued} organizer channel invites`);
  } catch (error) {
    console.error(
      "slack: organizer invite backfill failed:",
      error instanceof Error ? error.message : "unknown error",
    );
  }
  try {
    const { queueChannelInvites } = await import("@/lib/channel-invites");
    const { getPool } = await import("@/lib/db");
    const queued = await queueChannelInvites(getPool(), { all: true });
    if (queued) console.log(`slack: queued ${queued} event channel invites`);
  } catch (error) {
    console.error(
      "slack: event channel invite backfill failed:",
      error instanceof Error ? error.message : "unknown error",
    );
  }
  try {
    const { dropFormerAdmins } = await import("@/lib/admin");
    const dropped = await dropFormerAdmins();
    if (dropped) console.log(`admin: removed ${dropped} former admin roles`);
  } catch (error) {
    console.error(
      "admin: former admin cleanup failed:",
      error instanceof Error ? error.message : "unknown error",
    );
  }
  startOutboxWorker({
    email: smtpConfigured()
      ? emailSender(createSmtpTransport(), process.env.MAIL_FROM!)
      : undefined,
    slack: process.env.SLACK_BOT_TOKEN ? slackSender() : undefined,
    webhook: webhookSender(),
  });
  const { startRateLimitJob, startSlackNameJob } =
    await import("@/jobs/schedule");
  startRateLimitJob();
  if (process.env.SLACK_BOT_TOKEN) startSlackNameJob();

  // Production only. The weekly reconcile deletes every Cloudflare hostname
  // the connected database doesn't know, so a dev server holding the real
  // CF_TOKEN next to a local database would delete organizers' live domains.
  if (process.env.NODE_ENV !== "production") {
    console.warn("domains: not production, custom domain jobs are off");
  } else if (process.env.CF_TOKEN && process.env.CF_ZONE_ID) {
    const { cloudflareFromEnv } = await import("@/lib/cloudflare");
    const { startDomainJobs } = await import("@/jobs/schedule");
    // A zone ID is 32 hex characters; anything else fails every API call.
    if (!/^[0-9a-f]{32}$/.test(process.env.CF_ZONE_ID)) {
      console.warn(
        "domains: CF_ZONE_ID doesn't look like a zone ID (32 hex characters)",
      );
    }
    startDomainJobs(cloudflareFromEnv());
  } else {
    console.warn(
      "domains: CF_TOKEN or CF_ZONE_ID not configured, custom domain jobs are off",
    );
  }
}
