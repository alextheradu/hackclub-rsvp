import type { Metadata } from "next";
import { Fragment, type ReactNode } from "react";
import { Code, MethodTag } from "@/components/api/parts";
import { SiteHeader } from "@/components/api/SiteHeader";
import buttons from "@/components/buttons.module.css";
import { DitherWord } from "@/components/dither/DitherWord";
import {
  API_BASE as BASE,
  ERRORS,
  MCP_URL,
  mcpCommand,
  mcpConfig,
  type Method,
} from "@/lib/api/endpoints";
import { TOOLS } from "@/lib/api/mcp";
import { Sidebar } from "./Sidebar";
import { TryIt } from "./TryIt";
import styles from "./page.module.css";

export const metadata: Metadata = {
  title: "API docs · hackclub.rsvp",
  description:
    "Use hackclub.rsvp from your own code or AI app: create events, check who registered or cancelled, embed an RSVP card, and get webhooks or an RSS feed.",
  alternates: { types: { "application/rss+xml": "/api/v1/feed.xml" } },
};

const GROUPS = [
  {
    label: "Get started",
    items: [
      ["start", "Quick start"],
      ["widget", "Embed widget"],
      ["keys", "API keys"],
      ["mcp", "MCP server"],
      ["/api/v1/openapi.json", "OpenAPI file"],
    ],
  },
  {
    label: "Events",
    items: [
      ["your-events", "List your events", "GET"],
      ["read-event", "Read an event", "GET"],
      ["create-event", "Create an event", "POST"],
      ["edit-event", "Edit an event", "PATCH"],
      ["publish-event", "Publish an event", "POST"],
      ["sub-events", "Sub-events"],
    ],
  },
  {
    label: "RSVPs",
    items: [
      ["list", "List attendees", "GET"],
      ["lookup", "Check one person", "GET"],
      ["create", "Create an RSVP", "POST"],
      ["cancel", "Cancel an RSVP", "DELETE"],
    ],
  },
  {
    label: "Hear about changes",
    items: [
      ["changes", "Get changes", "GET"],
      ["feed", "RSS feed", "GET"],
      ["webhooks", "Webhooks"],
    ],
  },
  {
    label: "Reference",
    items: [
      ["errors", "Errors"],
      ["limits", "Rate limits"],
    ],
  },
] as const;

const WEBHOOK_TYPES: [string, string][] = [
  ["rsvp.created", "Someone RSVPed. status says confirmed or waitlisted."],
  ["rsvp.updated", "Someone edited their answers."],
  ["rsvp.cancelled", "An RSVP was cancelled, by the attendee or by you."],
  ["rsvp.promoted", "Someone moved from the waitlist to confirmed."],
  ["webhook.test", "You pressed Send test. data holds only the event."],
];

// The explanation on the left, its code on the right, and anything that needs
// the full width under both.
function Section({
  id,
  title,
  code,
  wide,
  children,
}: {
  id?: (typeof GROUPS)[number]["items"][number][0];
  title: string;
  code?: ReactNode;
  wide?: ReactNode;
  children: ReactNode;
}) {
  // Without an id it continues the section above, one level down.
  const Heading = id ? "h2" : "h3";
  return (
    <section id={id} className={id ? styles.section : styles.subsection}>
      <div className={styles.text}>
        <Heading>{title}</Heading>
        {children}
      </div>
      {code && (
        <div className={styles.side}>
          <div className={styles.stick}>{code}</div>
        </div>
      )}
      {wide && <div className={styles.wide}>{wide}</div>}
    </section>
  );
}

// Details most readers can skip.
function More({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className={styles.more}>
      <summary>{label}</summary>
      <div>{children}</div>
    </details>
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
      {/* How tools find the API description from the docs (RFC 8631). */}
      <link
        rel="service-desc"
        type="application/json"
        href="/api/v1/openapi.json"
      />
      <SiteHeader>
        <a href="/api/v1/openapi.json" className={styles.topLink}>
          OpenAPI
        </a>
      </SiteHeader>

      <div className={styles.hero}>
        <DitherWord word="DOCS" className={styles.big} />
        <div className={styles.pitch}>
          <h1>Bring your own signup page.</h1>
          <div>
            <p>
              Your YSWS already has a site. Keep it, and let hackclub.rsvp
              handle capacity, the waitlist and confirmations behind it.
            </p>
            <div className={styles.actions}>
              <a
                className={`${buttons.btn} ${buttons.primary}`}
                href="/dashboard/api"
              >
                Get an API key
              </a>
              <a className={buttons.btn} href="#start">
                Quick start
              </a>
            </div>
          </div>
        </div>
      </div>

      <div className={styles.layout}>
        <Sidebar groups={GROUPS} />
        <main className={styles.main}>
          <Section
            id="start"
            title="Quick start"
            code={
              <>
                <Code label="Base URL">{BASE}</Code>
                <Code label="First request">{`curl -H "Authorization: Bearer $RSVP_KEY" \\
  ${BASE}/events`}</Code>
              </>
            }
          >
            <ol className={styles.steps}>
              <li>
                Open <a href="/dashboard/api">Developer</a> in your dashboard
                and create a key. Copy it then; it is shown once.
              </li>
              <li>
                Create an event in the <a href="/dashboard">dashboard</a> or{" "}
                <a href="#create-event">with the API</a>, then publish it.
              </li>
              <li>
                Call the API from your server with the key as a bearer token.
              </li>
            </ol>
            <p>
              Requests and responses are JSON. Times are ISO 8601 in UTC. Events
              are named by their slug and RSVPs by a numeric <code>id</code>;
              both are stable. The API lives on <code>hackclub.rsvp</code> only,
              not on event subdomains or custom domains.
            </p>
            <p>
              All of this is also in one{" "}
              <a href="/api/v1/openapi.json">OpenAPI file</a>. Give it to an AI
              app, or import it into Postman or a client generator.
            </p>
          </Section>

          <Section
            id="widget"
            title="Embed widget"
            code={
              <>
                <Code label="HTML">{`<script src="https://hackclub.rsvp/widget.js" data-event="my-ysws" async></script>`}</Code>
                <Code label="Know when someone RSVPs">{`document.addEventListener("hackclub-rsvp", (e) => {
  const { event, status } = e.detail;
  if (event === "my-ysws" && status === "confirmed") {
    document.querySelector("#step-2").hidden = false;
  }
});`}</Code>
              </>
            }
          >
            <p>
              No code and no key: paste one tag where the card should appear. It
              shows the event&apos;s title, date, spots left and an RSVP button.
              Copy it ready-made from <strong>Settings</strong> on the event.
            </p>
            <p>
              The button opens a small <code>hackclub.rsvp</code> window over
              your page, where people sign in and answer your questions. It
              closes itself, and the card says <em>You&apos;re going</em>. If
              the browser blocks the window, the button opens the event page
              instead.
            </p>
            <p>
              Your page can react too: the card fires a{" "}
              <code>hackclub-rsvp</code> event with the event&apos;s slug and a{" "}
              <code>status</code> of <code>confirmed</code>,{" "}
              <code>waitlisted</code> or <code>cancelled</code>. It never says
              who the person is, and after a reload the card starts over with{" "}
              <em>RSVP</em>.
            </p>
            <p className={styles.warning}>
              <strong>Don&apos;t give anything out because of it.</strong> It
              comes from the visitor&apos;s browser, so they can fake it.{" "}
              <a href="#lookup">Check the person</a> from your server, or use{" "}
              <a href="#webhooks">webhooks</a>.
            </p>
            <p>
              The card renders right after the tag, in its own Shadow DOM, so
              your page&apos;s CSS won&apos;t change it. It reads the public{" "}
              <a href="#read-event">event endpoint</a>, so it counts toward the
              per-IP rate limit like any other request. Full events show{" "}
              <em>Join the waitlist</em>; cancelled and finished events show a
              note instead of a button. If your site sends{" "}
              <code>Cross-Origin-Opener-Policy: same-origin</code>, change it to{" "}
              <code>same-origin-allow-popups</code>, or the card can&apos;t hear
              back from the window.
            </p>
          </Section>

          <Section
            id="keys"
            title="API keys"
            code={
              <>
                <Code label="Header">{`Authorization: Bearer rsvp_...`}</Code>
              </>
            }
          >
            <p>
              A key acts as you. It works on every event you organize, including
              ones you make later, and stops working on an event when you stop
              organizing it. Create and revoke keys in{" "}
              <a href="/dashboard/api">Developer</a>; you can have up to 10.
            </p>
            <p>
              Each key either only reads, or reads and changes. Pick the first
              unless you need more: sending a change with it gets{" "}
              <code>403 read_only_key</code>. Keys are stored as hashes, so a
              lost key can&apos;t be recovered. Revoke it and create another.
            </p>
            <p className={styles.warning}>
              <strong>Keep keys on your server.</strong> A key in browser code
              is a key anyone can copy. The keyed endpoints send no CORS
              headers, so browsers on other sites can&apos;t call them anyway.
            </p>
            <More label="Keys made in an event's Settings">
              <p>
                Older keys were made in one event&apos;s Settings and work for
                that event and its sub-events only. They keep working for
                everything except listing, creating, editing and publishing
                events.
              </p>
            </More>
          </Section>

          <Section
            id="mcp"
            title="MCP server"
            code={
              <>
                <Code label="Address">{MCP_URL}</Code>
                <Code label="Claude Code">{mcpCommand}</Code>
                <Code label="Cursor, in mcp.json">{mcpConfig}</Code>
              </>
            }
          >
            <p>
              MCP lets an AI app use hackclub.rsvp directly, without writing
              code first. Add this address with your API key as a bearer token.
            </p>
            <p>
              An app only sees the tools its key can use, so start with a key
              that only reads. The server speaks Streamable HTTP and has no
              sign-in of its own, so apps that can only connect by signing in
              don&apos;t work yet.
            </p>
            <More label="What an app can do with it">
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th scope="col">Tool</th>
                      <th scope="col">What it does</th>
                      <th scope="col">Key</th>
                    </tr>
                  </thead>
                  <tbody>
                    {TOOLS.map(({ name, title, needs }) => (
                      <tr key={name}>
                        <td className={styles.nowrap}>
                          <code>{name}</code>
                        </td>
                        <td>{title}</td>
                        <td className={styles.nowrap}>
                          {needs?.write ? "Read and change" : "Any"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </More>
          </Section>

          <Section
            id="your-events"
            title="List your events"
            code={
              <>
                <Code label="Request">{`curl -H "Authorization: Bearer $RSVP_KEY" ${BASE}/events`}</Code>
                <Code label="Response · 200">{`{
  "events": [
    {
      "key": "my-ysws",
      "title": "My YSWS",
      "kind": "ysws",
      "organizer": "My Club",
      "published": true,
      "cancelled": false,
      "starts_at": "2026-12-06T02:00:00.000Z",
      "ends_at": null,
      "timezone": "America/New_York",
      "capacity": 50,
      "confirmed_count": 12,
      "waitlisted_count": 0,
      "url": "https://hackclub.rsvp/my-ysws"
    }
  ]
}`}</Code>
              </>
            }
          >
            <Endpoint method="GET" path="/events" />
            <p>
              Every event you organize, with drafts and cancelled ones. Use{" "}
              <code>key</code> wherever these endpoints take{" "}
              <code>{"{slug}"}</code>.
            </p>
          </Section>

          <Section
            id="read-event"
            title="Read an event"
            code={
              <>
                <Code label="Request">{`curl ${BASE}/events/my-ysws`}</Code>
                <Code label="Response · 200">{`{
  "event": {
    "slug": "my-ysws",
    "parent": null,
    "title": "My YSWS",
    "kind": "ysws",
    "published": true,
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
        "published": true,
        "url": "https://hackclub.rsvp/my-ysws/kickoff"
      }
    ]
  }
}`}</Code>
              </>
            }
          >
            <Endpoint method="GET" path="/events/{slug}" />
            <p>
              Public, no key needed, and callable straight from a browser on any
              site. Use it to show spots left on your own page. Try it with the
              last part of any event&apos;s link:
            </p>
            <TryIt />
            <p>
              Availability is a snapshot. Whether someone actually gets a seat
              is decided when you create their RSVP.
            </p>
            <More label="What each field means">
              <dl className={styles.fields}>
                <dt>
                  <code>kind</code>
                </dt>
                <dd>
                  <code>ysws</code> or <code>irl</code>.
                </dd>
                <dt>
                  <code>published</code>
                </dt>
                <dd>
                  <code>false</code> only for a draft, which you can read by
                  sending your API key.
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
                  Whether there is an online link. Only people who are going see
                  it, on the event page, so <code>online_url</code> is always{" "}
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
                  <code>null</code> when the organizer hasn&apos;t uploaded one.
                  The address changes whenever the logo is replaced, so read it
                  from this response instead of saving it.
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
                  The organizer&apos;s custom RSVP questions. <code>type</code>{" "}
                  is <code>text</code>, <code>long_text</code>,{" "}
                  <code>select</code> or <code>checkbox</code>;{" "}
                  <code>options</code> is only filled for <code>select</code>.
                </dd>
              </dl>
            </More>
          </Section>

          <Section
            id="create-event"
            title="Create an event"
            code={
              <>
                <Code label="Request">{`curl -X POST \\
  -H "Authorization: Bearer $RSVP_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "title": "Winter Hack Night",
    "kind": "irl",
    "starts_at": "2027-01-15T18:00:00-05:00",
    "timezone": "America/New_York",
    "location": "Burlington, VT",
    "capacity": 40
  }' \\
  ${BASE}/events`}</Code>
              </>
            }
          >
            <Endpoint method="POST" path="/events" />
            <p>
              Makes a draft that only its organizers can see, in the same
              dashboard as your other events.{" "}
              <a href="#publish-event">Publish it</a> when it is ready.
            </p>
            <p>
              Returns <code>201</code> with the event, in the same shape as{" "}
              <a href="#read-event">reading one</a>. Only <code>title</code> and{" "}
              <code>kind</code> are always required.
            </p>
            <p>
              Anything wrong gets <code>422 invalid_event</code>, with{" "}
              <code>error.field</code> naming the field. You can create 10
              events an hour.
            </p>
            <More label="Every field you can send">
              <dl className={styles.fields}>
                <dt>
                  <code>kind</code>
                </dt>
                <dd>
                  <code>ysws</code> for an online program or <code>irl</code>{" "}
                  for an in-person event, which also needs{" "}
                  <code>starts_at</code>.
                </dd>
                <dt>
                  <code>slug</code>
                </dt>
                <dd>
                  The event&apos;s address. Made from the title if you leave it
                  out.
                </dd>
                <dt>
                  <code>starts_at</code>, <code>ends_at</code>
                </dt>
                <dd>
                  Times with an offset, like{" "}
                  <code>2027-01-15T18:00:00-05:00</code>.
                </dd>
                <dt>
                  <code>timezone</code>
                </dt>
                <dd>
                  The one shown to attendees. <code>UTC</code> if you leave it
                  out.
                </dd>
                <dt>
                  <code>capacity</code>
                </dt>
                <dd>
                  Leave out for no limit. Past it, people join the waitlist.
                </dd>
                <dt>
                  <code>description</code>
                </dt>
                <dd>Text for the event page.</dd>
                <dt>
                  <code>website</code>
                </dt>
                <dd>
                  For <code>ysws</code> only.
                </dd>
                <dt>
                  <code>location</code>, <code>online_url</code>
                </dt>
                <dd>
                  For <code>irl</code> only. Only people who are going see{" "}
                  <code>online_url</code>.
                </dd>
                <dt>
                  <code>rsvps_open_at</code>, <code>rsvps_close_at</code>
                </dt>
                <dd>When people can start and stop RSVPing.</dd>
                <dt>
                  <code>requires_verification</code>
                </dt>
                <dd>
                  <code>true</code> to only let in people verified by Hack Club.
                </dd>
                <dt>
                  <code>parent</code>
                </dt>
                <dd>
                  The slug of your YSWS, to make this a{" "}
                  <a href="#sub-events">sub-event</a> of it.
                </dd>
                <dt>
                  <code>organizer</code>
                </dt>
                <dd>
                  The slug of the organization running it. Only needed if you
                  have more than one; the error lists them.
                </dd>
              </dl>
            </More>
          </Section>

          <Section
            id="edit-event"
            title="Edit an event"
            code={
              <>
                <Code label="Request">{`curl -X PATCH \\
  -H "Authorization: Bearer $RSVP_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"capacity": 60, "ends_at": null}' \\
  ${BASE}/events/winter-hack-night`}</Code>
              </>
            }
          >
            <Endpoint method="PATCH" path="/events/{slug}" />
            <p>
              Send only what should change. <code>null</code> clears a field.{" "}
              <code>kind</code>, <code>slug</code>, <code>parent</code> and{" "}
              <code>organizer</code> can&apos;t change. This does what saving in
              the dashboard does: people who RSVPed hear about a new time or
              place, and raising <code>capacity</code> lets people in from the
              waitlist.
            </p>
            <p>
              Everything else, like questions, design, co-organizers, the public
              list and cancelling an event, is only in the dashboard.
            </p>
          </Section>

          <Section
            id="publish-event"
            title="Publish an event"
            code={
              <>
                <Code label="Request">{`curl -X POST -H "Authorization: Bearer $RSVP_KEY" \\
  ${BASE}/events/winter-hack-night/publish`}</Code>
              </>
            }
          >
            <Endpoint method="POST" path="/events/{slug}/publish" />
            <p>
              Opens a draft to everyone and returns the event. This can&apos;t
              be undone. Publishing twice changes nothing.
            </p>
          </Section>

          <Section
            id="sub-events"
            title="Sub-events"
            code={
              <>
                <Code label="Request">{`curl -H "Authorization: Bearer $RSVP_KEY" \\
  ${BASE}/events/my-ysws.kickoff/rsvps`}</Code>
              </>
            }
          >
            <p>
              A YSWS can have events of its own under it, such as a kickoff call
              or a workshop. Each has its own page, capacity, waitlist and
              questions. <a href="#read-event">Reading the YSWS</a> lists the
              published ones in <code>sub_events</code>.
            </p>
            <p>
              To work with one, use its <code>key</code> wherever these
              endpoints take <code>{"{slug}"}</code>:
            </p>
            <More label="How they differ from other events">
              <dl className={styles.fields}>
                <dt>API key</dt>
                <dd>Yours works for sub-events too.</dd>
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
                  The organizer can require an RSVP to the YSWS first. Creating
                  an RSVP for a sub-event then returns this <code>403</code>{" "}
                  until the attendee is confirmed for the YSWS. Being on its
                  waitlist is not enough.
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
                  RSVPs to its sub-events. <code>data.event.slug</code> is then
                  the sub-event&apos;s slug and <code>data.event.parent</code>{" "}
                  the YSWS&apos;s. On the YSWS&apos;s own RSVPs{" "}
                  <code>parent</code> is <code>null</code>.
                </dd>
              </dl>
            </More>
          </Section>

          <Section
            id="list"
            title="List attendees"
            code={
              <>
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
              </>
            }
          >
            <Endpoint method="GET" path="/events/{slug}/rsvps" />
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
              <code>slack_id</code> can be <code>null</code>. <code>name</code>{" "}
              is their Slack name when they have one. <code>email</code> is{" "}
              <code>null</code> for someone who RSVPed from Slack and has never
              signed in.
            </p>
          </Section>

          <Section
            id="lookup"
            title="Check one person"
            code={
              <>
                <Code label="Request">{`curl -H "Authorization: Bearer $RSVP_KEY" \\
  "${BASE}/events/my-ysws/rsvps/lookup?slack_id=U0123ABC"`}</Code>
                <Code label="Response · 200">{`{
  "registered": true,
  "rsvp": {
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
}`}</Code>
              </>
            }
          >
            <Endpoint method="GET" path="/events/{slug}/rsvps/lookup" />
            <p>
              Is this person registered? Ask with their <code>slack_id</code> or
              their <code>email</code>, one or the other.
            </p>
            <dl className={styles.fields}>
              <dt>Registered</dt>
              <dd>
                <code>registered</code> is <code>true</code>. Check{" "}
                <code>rsvp.status</code> if the waitlist matters to you: it is{" "}
                <code>confirmed</code> or <code>waitlisted</code>.
              </dd>
              <dt>Cancelled</dt>
              <dd>
                <code>registered</code> is <code>false</code> and{" "}
                <code>rsvp</code> is the one they cancelled.{" "}
                <code>status_changed_at</code> says when.
              </dd>
              <dt>Never registered</dt>
              <dd>
                <code>registered</code> is <code>false</code> and{" "}
                <code>rsvp</code> is <code>null</code>. This is still a{" "}
                <code>200</code>.
              </dd>
            </dl>
            <p>
              Prefer <code>slack_id</code> when you have it. Someone who RSVPed
              from Slack and has never signed in has no email here, and people
              sign up with a different address than you expect. URL-encode
              emails: a <code>+</code> has to be sent as <code>%2B</code>.
            </p>
          </Section>

          <Section
            id="create"
            title="Create an RSVP"
            code={
              <>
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
              </>
            }
          >
            <Endpoint method="POST" path="/events/{slug}/rsvps" />
            <p>
              The attendee has to prove who they are, and an email address you
              send us proves nothing. So they sign in with{" "}
              <a href="https://auth.hackclub.com">Hack Club Auth</a> on your
              site, through your own Hack Club Auth app, and your server passes
              along the access token it got back. We ask Hack Club Auth who owns
              the token and RSVP that person. The token is not stored.
            </p>
            <p>
              Request the <code>openid email</code> scopes at least. Add{" "}
              <code>name</code>, <code>slack_id</code> and{" "}
              <code>verification_status</code> so confirmations and eligibility
              checks work for people who have never used hackclub.rsvp.
            </p>
            <p>
              <code>status</code> is <code>confirmed</code> or{" "}
              <code>waitlisted</code>. The attendee gets the same Slack message
              as on a hosted page, if they have Slack linked, and the
              event&apos;s verification requirement still applies. We don&apos;t
              send email.
            </p>
            <p>
              Send <code>answers</code> keyed by question id from the
              event&apos;s <code>questions</code>: a string for{" "}
              <code>text</code>, <code>long_text</code> and <code>select</code>{" "}
              (one of its <code>options</code>), <code>true</code> or{" "}
              <code>false</code> for <code>checkbox</code>. Unknown ids are
              ignored, and you can leave <code>answers</code> out when no
              question is required. Missing or invalid answers get{" "}
              <code>422 invalid_answers</code>, with <code>error.fields</code>{" "}
              mapping each bad question id to a reason.
            </p>
            <p>
              Safe to retry: if the person already has an RSVP for the event,
              you get that RSVP back and nothing changes.
            </p>
          </Section>

          <Section
            id="cancel"
            title="Cancel an RSVP"
            code={
              <>
                <Code label="Request">{`curl -X DELETE -H "Authorization: Bearer $RSVP_KEY" \\
  ${BASE}/events/my-ysws/rsvps/42`}</Code>
              </>
            }
          >
            <Endpoint method="DELETE" path="/events/{slug}/rsvps/{id}" />
            <p>
              Returns the RSVP with{" "}
              <code>&quot;status&quot;: &quot;cancelled&quot;</code>. If that
              frees a seat, the next person on the waitlist is confirmed and
              told. Cancelling twice returns the same RSVP unchanged, so this is
              safe to retry too.
            </p>
            <p>
              To read one RSVP without changing it, send <code>GET</code> to the
              same path.
            </p>
          </Section>

          <Section
            id="changes"
            title="Get changes"
            code={
              <>
                <Code label="Request">{`curl -H "Authorization: Bearer $RSVP_KEY" \\
  "${BASE}/events/my-ysws/changes?cursor=1796149330000000_41"`}</Code>
                <Code label="Response · 200">{`{
  "changes": [
    {
      "type": "rsvp.cancelled",
      "rsvp": {
        "id": 38,
        "status": "cancelled",
        "created_at": "2026-11-30T15:04:00.000Z",
        "status_changed_at": "2026-12-02T09:12:44.000Z",
        "attendee": {
          "name": "Grace",
          "email": "grace@example.com",
          "slack_id": "U0456DEF"
        },
        "answers": { "gh": "grace" }
      }
    }
  ],
  "next_cursor": "1796202764000000_38",
  "has_more": false
}`}</Code>
                <Code label="Node.js">{`// load and save are yours: a file or a database row will do.
let cursor = await load();
let page;
do {
  const url = new URL("${BASE}/events/my-ysws/changes");
  if (cursor) url.searchParams.set("cursor", cursor);
  const res = await fetch(url, {
    headers: { Authorization: \`Bearer \${process.env.RSVP_KEY}\` },
  });
  if (!res.ok) throw new Error(\`changes: \${res.status}\`);
  page = await res.json();

  for (const { type, rsvp } of page.changes) {
    if (type === "rsvp.created") console.log("registered", rsvp.attendee.name);
    if (type === "rsvp.cancelled") console.log("cancelled", rsvp.attendee.name);
  }
  cursor = page.next_cursor;
  await save(cursor);
} while (page.has_more);`}</Code>
              </>
            }
          >
            <Endpoint method="GET" path="/events/{slug}/changes" />
            <p>
              Everyone who registered, cancelled or got off the waitlist since
              you last asked, oldest first. Use it from a script or a cron job.
              If you run a server, <a href="#webhooks">webhooks</a> reach you
              sooner.
            </p>
            <dl className={styles.fields}>
              <dt>
                <code>type</code>
              </dt>
              <dd>
                <code>rsvp.created</code>, <code>rsvp.cancelled</code> or{" "}
                <code>rsvp.promoted</code>, meaning the same as in{" "}
                <a href="#webhooks">webhooks</a>. Edited answers aren&apos;t
                listed.
              </dd>
              <dt>
                <code>cursor</code>
              </dt>
              <dd>
                Optional. The <code>next_cursor</code> from your last call.
                Leave it out the first time to start from the beginning.
              </dd>
              <dt>
                <code>limit</code>
              </dt>
              <dd>Optional. 1 to 100, default 50.</dd>
              <dt>
                <code>has_more</code>
              </dt>
              <dd>
                <code>true</code> when another page is ready now.
              </dd>
            </dl>
            <p>
              Always save <code>next_cursor</code>, even when{" "}
              <code>changes</code> is empty. You get each RSVP&apos;s latest
              change, not every step: someone who registers and cancels between
              two calls shows up once, as <code>rsvp.cancelled</code>. If they
              register again, that is a new RSVP with a new <code>id</code>.
            </p>
          </Section>

          <Section
            id="feed"
            title="RSS feed"
            code={
              <>
                <Code label="Every listed event">{`${BASE}/feed.xml`}</Code>
                <Code label="One event">{`${BASE}/events/my-ysws/feed.xml`}</Code>
              </>
            }
          >
            <Endpoint method="GET" path="/feed.xml" />
            <p>
              The latest 50 changes, newest first, for a feed reader or
              Slack&apos;s <code>/feed</code>. Public, no key needed. Follow
              every event in the <a href="/events">public list</a>, or just one.
            </p>
            <p>
              Anyone can read these, so they say that someone registered or
              cancelled, never who. To see who,{" "}
              <a href="#changes">get changes</a> with your key. Drafts are left
              out.
            </p>
          </Section>

          <Section
            id="webhooks"
            title="Webhooks"
            code={
              <>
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
              </>
            }
          >
            <p>
              Let us tell you when someone registers or cancels. If your code
              can&apos;t receive requests, <a href="#changes">get changes</a>{" "}
              instead. Add an endpoint URL in the event&apos;s{" "}
              <strong>Settings</strong>, up to 3 per event, and we send it a{" "}
              <code>POST</code> for each change. The URL must be{" "}
              <code>https</code> on a public hostname.
            </p>
            <dl className={styles.fields}>
              {WEBHOOK_TYPES.map(([type, when]) => (
                <Fragment key={type}>
                  <dt>
                    <code>{type}</code>
                  </dt>
                  <dd>{when}</dd>
                </Fragment>
              ))}
            </dl>
            <p>
              <code>data.rsvp</code> has the same shape as the API&apos;s RSVPs,
              captured at the moment of the change. <code>sent_at</code> is when
              this attempt left our server; <code>status_changed_at</code> is
              when the status last changed, so editing answers doesn&apos;t move
              it.
            </p>
          </Section>

          <Section
            title="Check the signature"
            code={
              <>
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
              </>
            }
          >
            <p>
              Anyone can POST to your URL, so verify every request. Adding an
              endpoint shows its signing secret once. Each request carries{" "}
              <code>Rsvp-Signature: t=&lt;unix seconds&gt;,v1=&lt;hex&gt;</code>
              , where <code>v1</code> is the HMAC-SHA256 of <code>t</code>, a
              dot and the raw body, keyed with your secret. Reject a request
              whose signature doesn&apos;t match or whose <code>t</code> is more
              than 5 minutes old.
            </p>
          </Section>

          <Section title="Delivery">
            <p>
              Answer with any <code>2xx</code> within 10 seconds. Anything else,
              a redirect included, counts as a failure and is retried with
              growing gaps: 8 attempts over about an hour, then we give up. A
              delivery can arrive more than once or out of order, so
              de-duplicate on <code>id</code>, which stays the same across
              retries. If two <code>rsvp.updated</code> deliveries for one RSVP
              swap places, the higher number in <code>id</code> has the newer
              answers. Removing an endpoint stops its pending deliveries.
            </p>
          </Section>

          <Section
            id="errors"
            title="Errors"
            wide={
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
            }
            code={
              <>
                <Code label="Response · 404">{`{
  "error": {
    "code": "not_found",
    "message": "No event has that slug."
  }
}`}</Code>
              </>
            }
          >
            <p>
              Errors come with a matching HTTP status and this body. Branch on{" "}
              <code>code</code>; <code>message</code> is written for people and
              may change.
            </p>
            <p>
              New events start as private drafts. Until one is{" "}
              <a href="#publish-event">published</a>, only its organizers&apos;
              keys can reach it. Everyone else gets <code>404 not_found</code>,
              and the embed widget finds no event.
            </p>
          </Section>

          <Section id="limits" title="Rate limits">
            <p>
              300 requests a minute per IP address, and 300 a minute per API
              key. Past either you get <code>429</code> with a{" "}
              <code>Retry-After</code> header saying how many seconds to wait.
            </p>
          </Section>
        </main>
      </div>
    </div>
  );
}
