import { Suspense } from "react";
import { adminStats, listDomains, outboxCounts } from "@/lib/admin";
import { summarizeDeadJobs } from "@/lib/outbox";
import buttons from "@/components/buttons.module.css";
import { Chip, type ChipTone } from "@/components/Chip";
import { removeDomainAction, retryOutboxAction } from "./actions";
import styles from "./admin.module.css";
import { requireAdmin } from "./data";

const DOMAIN_TONE: Record<string, ChipTone> = {
  active: "green",
  pending: "yellow",
  failed: "red",
};

function day(date: Date): string {
  return date.toISOString().slice(0, 10);
}

async function Overview() {
  await requireAdmin();
  const [stats, outbox, dead, domains] = await Promise.all([
    adminStats(),
    outboxCounts(),
    summarizeDeadJobs(),
    listDomains(),
  ]);
  const cap = Number(process.env.CF_MAX_DOMAINS) || 90;

  const tiles: [string, string | number][] = [
    ["Users", stats.users],
    ["Orgs", stats.orgs],
    ["Events", stats.events],
    ["Confirmed RSVPs", stats.confirmed],
    ["Waitlisted", stats.waitlisted],
    ["Custom domains", `${stats.liveDomains} / ${cap}`],
    ["Outbox pending", stats.outboxPending],
    ["Outbox failed", stats.outboxFailed],
  ];

  return (
    <>
      <section className={styles.section} aria-labelledby="stats-heading">
        <h2 id="stats-heading" className="sr-only">
          Totals
        </h2>
        <dl className={styles.stats}>
          {tiles.map(([label, value]) => (
            <div key={label} className={styles.stat}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className={styles.section} aria-labelledby="outbox-heading">
        <h2 id="outbox-heading" className={styles.sectionTitle}>
          Outbox
        </h2>
        <ul className={styles.list}>
          {outbox.map((row) => (
            <li key={row.channel} className={styles.row}>
              <div className={styles.main}>
                <span className={styles.name}>{row.channel}</span>
                <span className={`${styles.meta} ${styles.mono}`}>
                  {row.pending} pending · {row.failed} failed
                </span>
              </div>
              {row.failed > 0 && (
                <form action={retryOutboxAction}>
                  <input type="hidden" name="channel" value={row.channel} />
                  <button
                    type="submit"
                    className={`${buttons.btn} ${buttons.ghost}`}
                  >
                    Retry failed
                  </button>
                </form>
              )}
            </li>
          ))}
        </ul>
        {dead.length > 0 && (
          <ul className={styles.list}>
            {dead.map((job) => (
              <li
                key={`${job.channel}:${job.kind}:${job.lastError}`}
                className={styles.row}
              >
                <div className={styles.main}>
                  <span className={styles.meta}>
                    <span className={styles.mono}>{job.count}×</span>{" "}
                    {job.channel} / {job.kind}
                  </span>
                  <span className={styles.error}>
                    {job.lastError ?? "No error recorded"}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={styles.section} aria-labelledby="domains-heading">
        <h2 id="domains-heading" className={styles.sectionTitle}>
          Custom domains
        </h2>
        {domains.length === 0 ? (
          <p className={styles.empty}>No custom domains yet.</p>
        ) : (
          <ul className={styles.list}>
            {domains.map((domain) => (
              <li
                key={`${domain.eventId}:${domain.host}`}
                className={styles.row}
              >
                <div className={styles.main}>
                  <span className={styles.name}>{domain.host}</span>
                  <span className={styles.meta}>
                    {domain.eventSlug} · expires{" "}
                    <span className={styles.mono}>{day(domain.expiresAt)}</span>
                  </span>
                  {domain.failureReason && (
                    <span className={styles.error}>{domain.failureReason}</span>
                  )}
                </div>
                <Chip tone={DOMAIN_TONE[domain.status]}>{domain.status}</Chip>
                {domain.status !== "failed" && (
                  <form action={removeDomainAction}>
                    <input
                      type="hidden"
                      name="eventId"
                      value={domain.eventId}
                    />
                    <button
                      type="submit"
                      className={`${buttons.btn} ${buttons.ghost} ${buttons.danger}`}
                      aria-label={`Remove ${domain.host}`}
                    >
                      Remove
                    </button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

export default function AdminPage() {
  return (
    <Suspense fallback={<p className={styles.empty}>Loading…</p>}>
      <Overview />
    </Suspense>
  );
}
