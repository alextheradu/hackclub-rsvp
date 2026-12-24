import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import styles from "./page.module.css";

export const metadata: Metadata = {
  title: "API docs · hackclub.rsvp",
  description:
    "Use hackclub.rsvp as the RSVP backend for your own site: embed an RSVP card, read an event, list attendees, create and cancel RSVPs, get webhooks.",
};

const BASE = "https://hackclub.rsvp/api/v1";

const SECTIONS = [
  ["start", "Quick start"],
  ["widget", "Embed widget"],
  ["keys", "API keys"],
  ["read-event", "Read an event"],
  ["list", "List attendees"],
  ["create", "Create an RSVP"],
  ["cancel", "Cancel an RSVP"],
  ["sub-events", "Sub-events"],
  ["webhooks", "Webhooks"],
  ["errors", "Errors"],
  ["limits", "Rate limits"],
] as const;

type Method = "GET" | "POST" | "DELETE";

const ENDPOINTS: [Method, string, string, string][] = [
  ["GET", "/events/{slug}", "None", "Event details and availability"],
  ["GET", "/events/{slug}/rsvps", "API key", "List attendees, paginated"],
  ["POST", "/events/{slug}/rsvps", "API key", "RSVP a signed-in attendee"],
  ["GET", "/events/{slug}/rsvps/{id}", "API key", "Read one RSVP"],
  ["DELETE", "/events/{slug}/rsvps/{id}", "API key", "Cancel an RSVP"],
];

const WEBHOOK_TYPES: [string, string][] = [
  ["rsvp.created", "Someone RSVPed. status says confirmed or waitlisted."],
  ["rsvp.updated", "Someone edited their answers."],
  ["rsvp.cancelled", "An RSVP was cancelled, by the attendee or by you."],
  ["rsvp.promoted", "Someone moved from the waitlist to confirmed."],
  ["webhook.test", "You pressed Send test. data holds only the event."],
];

const ERRORS: [number, string, string][] = [
  [
    400,
    "invalid_request",
    "A parameter or the body is wrong. The message says which.",
  ],
  [401, "unauthorized", "The API key is missing, wrong or revoked."],
  [401, "invalid_attendee_token", "Hack Club Auth rejected hca_access_token."],
  [403, "forbidden", "The API key belongs to a different event."],
  [
    403,
    "not_eligible",
    "The event needs Hack Club verification and the attendee lacks it.",
  ],
  [403, "own_event", "Organizers can't RSVP to their own event."],
  [403, "attendee_banned", "The attendee's account is suspended."],
  [
    403,
    "parent_rsvp_required",
    "A sub-event whose program wants an RSVP to the program first.",
  ],
  [
    404,
    "not_found",
    "No such event, the event is still a draft, or the event has no RSVP with that id.",
  ],
  [409, "event_cancelled", "The event was cancelled."],
  [409, "rsvps_closed", "The event is over, or its RSVPs closed."],
  [409, "rsvps_not_open", "RSVPs open later, at rsvps_open_at."],
  [
    422,
    "attendee_email_missing",
    "A first-time attendee's token lacks the email scope.",
  ],
  [
    422,
    "invalid_answers",
    "Answers to the event's questions are missing or invalid. error.fields says which.",
  ],
  [429, "rate_limited", "Too many requests. Wait for Retry-After seconds."],
  [
    503,
    "auth_unavailable",
    "Hack Club Auth couldn't be reached. Nothing was created, so retry.",
  ],
];

function MethodTag({ method }: { method: Method }) {
  return (
    <span className={`${styles.method} ${styles[method.toLowerCase()]}`}>
      {method}
    </span>
  );
}

function Code({ label, children }: { label: string; children: string }) {
  return (
    <figure className={styles.code}>
      <figcaption className={styles.codeLabel}>{label}</figcaption>
      {/* Focusable so keyboard users can scroll long lines. */}
      <pre tabIndex={0}>
        <code>{children}</code>
      </pre>
    </figure>
  );
}

function Section({
  id,
  title,
  children,
}: {
  id: (typeof SECTIONS)[number][0];
  title: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={id} className={styles.section} aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`} className={styles.h2}>
        {title}
      </h2>
      {children}
    </section>
  );
}

function Endpoint({ method, path }: { method: Method; path: string }) {
  return (
    <p className={styles.endpoint}>
      <MethodTag method={method} />
      <code>{path}</code>
    </p>
  );
}

export default function ApiDocs() {
  return (
    <div className={styles.page}>
      <header className={styles.top}>
        <div className={styles.topInner}>
          <Link href="/" className={styles.brand}>
            hackclub<span>.rsvp</span>
          </Link>
          <a href="/dashboard" className={styles.topLink}>
            Dashboard
          </a>
        </div>
      </header>

      <main className={styles.main}>
        <h1 className={styles.title}>Bring your own signup page.</h1>
        <p className={styles.lede}>
          Your YSWS already has a site. Keep it, and let hackclub.rsvp handle
          capacity, the waitlist and confirmations behind it. Everything you
          create through the API shows up in the same dashboard as a hosted
          event.
        </p>

        <nav className={styles.toc} aria-label="On this page">
          {SECTIONS.map(([id, label]) => (
            <a key={id} href={`#${id}`}>
              {label}
            </a>
          ))}
        </nav>

        <Section id="start" title="Quick start">
          <ol className={styles.steps}>
            <li>
              Create your event in the <a href="/dashboard">dashboard</a> and
              press <strong>Publish</strong>. Until then it is a private draft
              and the API can&apos;t see it.
            </li>
            <li>
              Open the event&apos;s <strong>Settings</strong> and create an API
              key. Copy it then; it is shown once.
            </li>
            <li>
              Call the API from your server with the key as a bearer token.
            </li>
          </ol>
          <Code label="Base URL">{BASE}</Code>
          <p>
            Requests and responses are JSON. Times are ISO 8601 in UTC. Events
            are named by their slug and RSVPs by a numeric <code>id</code>; both
            are stable. The API lives on <code>hackclub.rsvp</code> only, not on
            event subdomains or custom domains.
          </p>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">Endpoint</th>
                  <th scope="col">Auth</th>
                  <th scope="col">What it does</th>
                </tr>
              </thead>
              <tbody>
                {ENDPOINTS.map(([method, path, auth, what]) => (
                  <tr key={method + path}>
                    <td className={styles.nowrap}>
                      <MethodTag method={method} /> <code>{path}</code>
                    </td>
                    <td className={styles.nowrap}>{auth}</td>
                    <td>{what}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        <Section id="widget" title="Embed widget">
          <p>
            No code and no key: paste one tag where the card should appear. It
            shows the event&apos;s title, date, spots left and an RSVP button
            that opens the event page, where people sign in and answer your
            questions. Copy it ready-made from the event&apos;s{" "}
            <strong>Settings</strong>.
          </p>
          <Code label="HTML">{`<script src="https://hackclub.rsvp/widget.js" data-event="my-ysws" async></script>`}</Code>
          <p>
            The card renders right after the tag, in its own Shadow DOM, so your
            page&apos;s CSS won&apos;t change it. It reads the public{" "}
            <a href="#read-event">event endpoint</a>, so it counts toward the
            per-IP rate limit like any other request. Full events show{" "}
            <em>Join the waitlist</em>; cancelled and finished events show a
            note instead of a button.
          </p>
        </Section>

        <Section id="keys" title="API keys">
          <p>
            A key works for one event. Create and revoke keys in that
            event&apos;s Settings; an event can have up to 10. Keys are stored
            as hashes, so a lost key can&apos;t be recovered. Revoke it and
            create another.
          </p>
          <Code label="Header">{`Authorization: Bearer rsvp_...`}</Code>
          <p className={styles.warning}>
            <strong>Keep keys on your server.</strong> A key in browser code is
            a key anyone can copy. The keyed endpoints send no CORS headers, so
            browsers on other sites can&apos;t call them anyway.
          </p>
        </Section>

        <Section id="read-event" title="Read an event">
          <Endpoint method="GET" path="/events/{slug}" />
          <p>
            Public, no key needed, and callable straight from a browser on any
            site. Use it to show spots left on your own page.
          </p>
          <Code label="Request">{`curl ${BASE}/events/my-ysws`}</Code>
          <Code label="Response · 200">{`{
  "event": {
    "slug": "my-ysws",
    "parent": null,
    "title": "My YSWS",
    "kind": "ysws",
    "description": null,
    "starts_at": "2026-12-06T02:00:00.000Z",
    "ends_at": null,
    "rsvps_open_at": null,
    "rsvps_close_at": null,
    "timezone": "America/New_York",
    "location": null,
    "online_url": null,
    "has_online_url": false,
    "website": "https://my-ysws.example",
    "url": "https://hackclub.rsvp/my-ysws",
    "logo_url": "https://hackclub.rsvp/my-ysws/logo/9f2c4e1a7b3d5c60.png",
    "organizer": "My Club",
    "requires_verification": false,
    "capacity": 50,
    "questions": [
      {
        "id": "gh",
        "label": "GitHub username",
        "type": "text",
        "required": true,
        "options": []
      }
    ],
    "availability": {
      "status": "open",
      "confirmed_count": 12,
      "waitlisted_count": 0,
      "spots_left": 38
    },
    "sub_events": [
      {
        "key": "my-ysws.kickoff",
        "slug": "kickoff",
        "title": "Kickoff call",
        "starts_at": "2026-12-01T23:00:00.000Z",
        "ends_at": null,
        "cancelled": false,
        "url": "https://hackclub.rsvp/my-ysws/kickoff"
      }
    ]
  }
}`}</Code>
          <dl className={styles.fields}>
            <dt>
              <code>kind</code>
            </dt>
            <dd>
              <code>ysws</code> or <code>irl</code>.
            </dd>
            <dt>
              <code>availability.status</code>
            </dt>
            <dd>
              <code>open</code>, <code>full</code> (new RSVPs join the
              waitlist), <code>not_open</code> (RSVPs open later),{" "}
              <code>closed</code> (the event is over or its RSVPs closed) or{" "}
              <code>cancelled</code>.
            </dd>
            <dt>
              <code>rsvps_open_at</code>, <code>rsvps_close_at</code>
            </dt>
            <dd>
              When the organizer set RSVPs to open and close, or{" "}
              <code>null</code>.
            </dd>
            <dt>
              <code>has_online_url</code>
            </dt>
            <dd>
              Whether there is an online link. Only people who are going see it,
              on the event page, so <code>online_url</code> is always{" "}
              <code>null</code>.
            </dd>
            <dt>
              <code>capacity</code>, <code>spots_left</code>
            </dt>
            <dd>
              <code>null</code> when the event has no limit.
            </dd>
            <dt>
              <code>starts_at</code>
            </dt>
            <dd>
              <code>null</code> for a YSWS program with no start date yet.
            </dd>
            <dt>
              <code>logo_url</code>
            </dt>
            <dd>
              The event&apos;s logo image (PNG, JPEG or WebP), or{" "}
              <code>null</code> when the organizer hasn&apos;t uploaded one. The
              address changes whenever the logo is replaced, so read it from
              this response instead of saving it.
            </dd>
            <dt>
              <code>parent</code>, <code>sub_events</code>
            </dt>
            <dd>
              See <a href="#sub-events">sub-events</a>.
            </dd>
            <dt>
              <code>questions</code>
            </dt>
            <dd>
              The organizer&apos;s custom RSVP questions. <code>type</code> is{" "}
              <code>text</code>, <code>long_text</code>, <code>select</code> or{" "}
              <code>checkbox</code>; <code>options</code> is only filled for{" "}
              <code>select</code>.
            </dd>
          </dl>
          <p>
            Availability is a snapshot. Whether someone actually gets a seat is
            decided when you create their RSVP.
          </p>
        </Section>

        <Section id="list" title="List attendees">
          <Endpoint method="GET" path="/events/{slug}/rsvps" />
          <Code label="Request">{`curl -H "Authorization: Bearer $RSVP_KEY" \\
  "${BASE}/events/my-ysws/rsvps?status=confirmed&limit=100"`}</Code>
          <Code label="Response · 200">{`{
  "rsvps": [
    {
      "id": 41,
      "status": "confirmed",
      "created_at": "2026-12-01T18:22:10.000Z",
      "status_changed_at": "2026-12-01T18:22:10.000Z",
      "attendee": {
        "name": "Ada",
        "email": "ada@example.com",
        "slack_id": "U0123ABC"
      },
      "answers": { "gh": "ada" }
    }
  ],
  "next_cursor": "41"
}`}</Code>
          <dl className={styles.fields}>
            <dt>
              <code>status</code>
            </dt>
            <dd>
              Optional. <code>confirmed</code>, <code>waitlisted</code> or{" "}
              <code>cancelled</code>. Leave it out for all three.
            </dd>
            <dt>
              <code>limit</code>
            </dt>
            <dd>Optional. 1 to 100, default 50.</dd>
            <dt>
              <code>cursor</code>
            </dt>
            <dd>
              Optional. The <code>next_cursor</code> from the previous page.
            </dd>
          </dl>
          <p>
            RSVPs come oldest first. Keep requesting with <code>cursor</code>{" "}
            until <code>next_cursor</code> is <code>null</code>. An
            attendee&apos;s <code>name</code>, <code>email</code> and{" "}
            <code>slack_id</code> can be <code>null</code>. <code>name</code> is
            their Slack name when they have one. <code>email</code> is{" "}
            <code>null</code> for someone who RSVPed from Slack and has never
            signed in.
          </p>
        </Section>

        <Section id="create" title="Create an RSVP">
          <Endpoint method="POST" path="/events/{slug}/rsvps" />
          <p>
            The attendee has to prove who they are, and an email address you
            send us proves nothing. So they sign in with{" "}
            <a href="https://auth.hackclub.com">Hack Club Auth</a> on your site,
            through your own Hack Club Auth app, and your server passes along
            the access token it got back. We ask Hack Club Auth who owns the
            token and RSVP that person. The token is not stored.
          </p>
          <p>
            Request the <code>openid email</code> scopes at least. Add{" "}
            <code>name</code>, <code>slack_id</code> and{" "}
            <code>verification_status</code> so confirmations and eligibility
            checks work for people who have never used hackclub.rsvp.
          </p>
          <Code label="Request">{`curl -X POST \\
  -H "Authorization: Bearer $RSVP_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"hca_access_token": "ATTENDEE_ACCESS_TOKEN", "answers": {"gh": "ada"}}' \\
  ${BASE}/events/my-ysws/rsvps`}</Code>
          <Code label="Response · 200">{`{
  "rsvp": {
    "id": 42,
    "status": "waitlisted",
    "created_at": "2026-12-02T09:00:00.000Z",
    "status_changed_at": "2026-12-02T09:00:00.000Z",
    "attendee": {
      "name": "Ada",
      "email": "ada@example.com",
      "slack_id": null
    },
    "answers": { "gh": "ada" }
  }
}`}</Code>
          <p>
            <code>status</code> is <code>confirmed</code> or{" "}
            <code>waitlisted</code>. The attendee gets the same confirmation
            email and Slack message as on a hosted page, and the event&apos;s
            verification requirement still applies.
          </p>
          <p>
            Send <code>answers</code> keyed by question id from the event&apos;s{" "}
            <code>questions</code>: a string for <code>text</code>,{" "}
            <code>long_text</code> and <code>select</code> (one of its{" "}
            <code>options</code>), <code>true</code> or <code>false</code> for{" "}
            <code>checkbox</code>. Unknown ids are ignored, and you can leave{" "}
            <code>answers</code> out when no question is required. Missing or
            invalid answers get <code>422 invalid_answers</code>, with{" "}
            <code>error.fields</code> mapping each bad question id to a reason.
          </p>
          <p>
            Safe to retry: if the person already has an RSVP for the event, you
            get that RSVP back and nothing changes.
          </p>
        </Section>

        <Section id="cancel" title="Cancel an RSVP">
          <Endpoint method="DELETE" path="/events/{slug}/rsvps/{id}" />
          <Code label="Request">{`curl -X DELETE -H "Authorization: Bearer $RSVP_KEY" \\
  ${BASE}/events/my-ysws/rsvps/42`}</Code>
          <p>
            Returns the RSVP with{" "}
            <code>&quot;status&quot;: &quot;cancelled&quot;</code>. If that
            frees a seat, the next person on the waitlist is confirmed and told.
            Cancelling twice returns the same RSVP unchanged, so this is safe to
            retry too.
          </p>
          <p>
            To read one RSVP without changing it, send <code>GET</code> to the
            same path.
          </p>
        </Section>

        <Section id="sub-events" title="Sub-events">
          <p>
            A YSWS can have events of its own under it, such as a kickoff call
            or a workshop. Each has its own page, capacity, waitlist and
            questions. <a href="#read-event">Reading the YSWS</a> lists the
            published ones in <code>sub_events</code>.
          </p>
          <p>
            To work with one, use its <code>key</code> wherever these endpoints
            take <code>{"{slug}"}</code>:
          </p>
          <Code label="Request">{`curl -H "Authorization: Bearer $RSVP_KEY" \\
  ${BASE}/events/my-ysws.kickoff/rsvps`}</Code>
          <dl className={styles.fields}>
            <dt>API key</dt>
            <dd>
              The YSWS&apos;s key works for all its sub-events. They have no
              keys of their own.
            </dd>
            <dt>
              <code>parent</code>
            </dt>
            <dd>
              On a sub-event, the slug of its YSWS. <code>null</code> on any
              other event.
            </dd>
            <dt>
              <code>parent_rsvp_required</code>
            </dt>
            <dd>
              The organizer can require an RSVP to the YSWS first. Creating an
              RSVP for a sub-event then returns this <code>403</code> until the
              attendee is confirmed for the YSWS. Being on its waitlist is not
              enough.
            </dd>
            <dt>
              <code>logo_url</code>
            </dt>
            <dd>
              On a sub-event, its YSWS&apos;s logo. A sub-event uses its
              YSWS&apos;s design and has no logo of its own.
            </dd>
            <dt>Webhooks</dt>
            <dd>
              The YSWS&apos;s <a href="#webhooks">webhooks</a> also fire for
              RSVPs to its sub-events. <code>data.event.slug</code> is then the
              sub-event&apos;s slug and <code>data.event.parent</code> the
              YSWS&apos;s. On the YSWS&apos;s own RSVPs <code>parent</code> is{" "}
              <code>null</code>.
            </dd>
          </dl>
        </Section>

        <Section id="webhooks" title="Webhooks">
          <p>
            Instead of polling the attendee list, let us tell you when it
            changes. Add an endpoint URL in the event&apos;s{" "}
            <strong>Settings</strong>, up to 3 per event, and we send it a{" "}
            <code>POST</code> for each change. The URL must be{" "}
            <code>https</code> on a public hostname.
          </p>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">Type</th>
                  <th scope="col">Sent when</th>
                </tr>
              </thead>
              <tbody>
                {WEBHOOK_TYPES.map(([type, when]) => (
                  <tr key={type}>
                    <td className={styles.nowrap}>
                      <code>{type}</code>
                    </td>
                    <td>{when}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Code label="Request body">{`{
  "id": "whd_1042",
  "type": "rsvp.created",
  "sent_at": "2026-12-02T09:00:01.000Z",
  "data": {
    "event": { "slug": "my-ysws", "parent": null },
    "rsvp": {
      "id": 42,
      "status": "waitlisted",
      "created_at": "2026-12-02T09:00:00.000Z",
      "status_changed_at": "2026-12-02T09:00:00.000Z",
      "attendee": {
        "name": "Ada",
        "email": "ada@example.com",
        "slack_id": null
      },
      "answers": { "gh": "ada" }
    }
  }
}`}</Code>
          <p>
            <code>data.rsvp</code> has the same shape as the API&apos;s RSVPs,
            captured at the moment of the change. <code>sent_at</code> is when
            this attempt left our server; <code>status_changed_at</code> is when
            the status last changed, so editing answers doesn&apos;t move it.
          </p>
          <h3 className={styles.h3}>Check the signature</h3>
          <p>
            Anyone can POST to your URL, so verify every request. Adding an
            endpoint shows its signing secret once. Each request carries{" "}
            <code>Rsvp-Signature: t=&lt;unix seconds&gt;,v1=&lt;hex&gt;</code>,
            where <code>v1</code> is the HMAC-SHA256 of <code>t</code>, a dot
            and the raw body, keyed with your secret. Reject a request whose
            signature doesn&apos;t match or whose <code>t</code> is more than 5
            minutes old.
          </p>
          <Code label="Node.js">{`import { createHmac, timingSafeEqual } from "node:crypto";

// rawBody: the request body exactly as received, before JSON parsing.
function verify(rawBody, header, secret) {
  const { t, v1 } = Object.fromEntries(
    header.split(",").map((part) => part.split("=")),
  );
  const expected = createHmac("sha256", secret)
    .update(\`\${t}.\${rawBody}\`)
    .digest("hex");
  const fresh = Math.abs(Date.now() / 1000 - Number(t)) < 300;
  return (
    fresh &&
    v1?.length === expected.length &&
    timingSafeEqual(Buffer.from(v1), Buffer.from(expected))
  );
}`}</Code>
          <h3 className={styles.h3}>Delivery</h3>
          <p>
            Answer with any <code>2xx</code> within 10 seconds. Anything else, a
            redirect included, counts as a failure and is retried with growing
            gaps: 8 attempts over about an hour, then we give up. A delivery can
            arrive more than once or out of order, so de-duplicate on{" "}
            <code>id</code>, which stays the same across retries. If two{" "}
            <code>rsvp.updated</code> deliveries for one RSVP swap places, the
            higher number in <code>id</code> has the newer answers. Removing an
            endpoint stops its pending deliveries.
          </p>
        </Section>

        <Section id="errors" title="Errors">
          <p>
            Errors come with a matching HTTP status and this body. Branch on{" "}
            <code>code</code>; <code>message</code> is written for people and
            may change.
          </p>
          <Code label="Response · 404">{`{
  "error": {
    "code": "not_found",
    "message": "No event has that slug."
  }
}`}</Code>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">Status</th>
                  <th scope="col">Code</th>
                  <th scope="col">Meaning</th>
                </tr>
              </thead>
              <tbody>
                {ERRORS.map(([status, code, meaning]) => (
                  <tr key={code}>
                    <td className={styles.mono}>{status}</td>
                    <td className={styles.nowrap}>
                      <code>{code}</code>
                    </td>
                    <td>{meaning}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            New events start as private drafts. Until an organizer presses{" "}
            <strong>Publish</strong> in the event&apos;s dashboard, every
            endpoint answers <code>404 not_found</code> for it, with or without
            an API key, and the embed widget finds no event. Publishing
            can&apos;t be undone.
          </p>
        </Section>

        <Section id="limits" title="Rate limits">
          <p>
            300 requests a minute per IP address, and 300 a minute per API key.
            Past either you get <code>429</code> with a <code>Retry-After</code>{" "}
            header saying how many seconds to wait.
          </p>
        </Section>
      </main>
    </div>
  );
}
