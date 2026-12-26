import type { Metadata } from "next";
import Home, { metadata as home } from "../page";

// The landing page for people who are signed in, whom "/" sends to the
// dashboard. Search engines should only list "/".
export const metadata: Metadata = {
  ...home,
  alternates: { canonical: home.openGraph!.url! },
};

export default Home;
