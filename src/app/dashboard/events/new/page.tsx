import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { rootDomain } from "@/lib/domain";
import { copyEventValues } from "@/lib/event-create";
import {
  canHaveSubRsvps,
  canManageEvent,
  getEventBySlug,
  listOrgsForUser,
} from "@/lib/events";
import { validateSlug } from "@/lib/slug";
import { TopBar } from "../../_components/TopBar";
import styles from "../../page.module.css";
import { NewEventForm } from "./NewEventForm";

export const metadata: Metadata = { title: "New event · hackclub.rsvp" };

type Props = PageProps<"/dashboard/events/new">;

// With ?parent=<slug> the new event is a sub-RSVP of that program. With
// ?copy=<dashboard key> the form starts filled in from that event.
async function NewEventContent({ searchParams }: Pick<Props, "searchParams">) {
  const { parent: parentSlug, copy } = await searchParams;
  const user = await getCurrentUser();
  if (!user) {
    redirect("/login?returnTo=/dashboard/events/new");
  }
  const orgs = await listOrgsForUser(user.id);

  let parent = null;
  if (parentSlug !== undefined) {
    parent =
      typeof parentSlug === "string" && validateSlug(parentSlug).ok
        ? await getEventBySlug(parentSlug)
        : null;
    if (
      !parent ||
      !canHaveSubRsvps(parent) ||
      !(await canManageEvent(user.id, parent.id))
    ) {
      notFound();
    }
  }

  let initial;
  if (copy !== undefined) {
    initial =
      typeof copy === "string"
        ? await copyEventValues(user.id, copy, orgs, parent?.id)
        : null;
    if (!initial) notFound();
  }

  return (
    <>
      <TopBar
        user={user}
        crumbs={[
          { label: "Events", href: "/dashboard" },
          ...(parent
            ? [
                {
                  label: parent.title,
                  href: `/dashboard/events/${parent.slug}`,
                },
              ]
            : []),
          { label: "New event" },
        ]}
      />
      <main id="main" className={styles.column}>
        <div className={styles.heading}>
          <h1 className={styles.title}>
            {parent ? `New event in ${parent.title}` : "New event"}
          </h1>
        </div>
        <NewEventForm
          // The router keeps a form's state between visits. This starts it
          // over for another event, or once this copy's URL name is used.
          key={`${copy} ${initial?.slug}`}
          initial={initial}
          orgs={orgs}
          root={rootDomain()}
          parent={
            parent && {
              slug: parent.slug,
              title: parent.title,
              customHost: parent.customHost,
            }
          }
        />
      </main>
    </>
  );
}

export default function NewEventPage({ searchParams }: Props) {
  return (
    <div className={`${styles.page} ${styles.narrow}`}>
      <Suspense fallback={<TopBar />}>
        <NewEventContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
