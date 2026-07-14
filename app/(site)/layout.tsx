import LandingShell from "@/components/LandingShell";

/**
 * Route-group layout for the landing experience. It renders LandingShell once;
 * every child route (/, /about, /citizens, /gtd-wl, /wallet-checker, /faq)
 * shares this layout, so navigating between them preserves the rendered page
 * (no remount / flash). Each child page is empty and only exports its own
 * SEO metadata. `children` renders nothing but keeps the segment routable.
 */
export default function SiteLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <>
      <LandingShell />
      {children}
    </>
  );
}
