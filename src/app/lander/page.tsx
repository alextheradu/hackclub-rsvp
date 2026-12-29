import type { Metadata } from "next";
import Home, { metadata as home } from "../page";

// The landing page's second address, from when "/" sent people who were signed
// in to the dashboard. Search engines should only list "/".
export const metadata: Metadata = {
  ...home,
  alternates: { canonical: home.openGraph!.url! },
};

export default Home;
