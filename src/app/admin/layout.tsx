import type { Metadata } from "next";
import { Suspense } from "react";
import { Tabs } from "@/components/Tabs";
import { TopBar } from "../dashboard/_components/TopBar";
import dash from "../dashboard/page.module.css";
import head from "../dashboard/events/[slug]/layout.module.css";
import { requireAdmin } from "./data";

export const metadata: Metadata = {
  title: { default: "Admin · hackclub.rsvp", template: "%s · Admin" },
  robots: { index: false },
};

const CRUMBS = [{ label: "Admin" }];

async function AdminHeader() {
  const user = await requireAdmin();
  return (
    <>
      <TopBar user={user} crumbs={CRUMBS} />
      <div className={head.head}>
        <h1 className={dash.title}>Admin</h1>
        <Tabs
          label="Admin sections"
          items={[
            { href: "/admin", label: "Overview", exact: true },
            { href: "/admin/events", label: "Events" },
            { href: "/admin/users", label: "Users" },
          ]}
        />
      </div>
    </>
  );
}

export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return (
    <div className={dash.page}>
      <Suspense fallback={<TopBar crumbs={CRUMBS} />}>
        <AdminHeader />
      </Suspense>
      <main id="main" className={head.body}>
        {children}
      </main>
    </div>
  );
}
