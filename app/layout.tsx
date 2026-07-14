import type { Metadata, Viewport } from "next";
import { Inter, Space_Grotesk } from "next/font/google";
import "./globals.css";
import SmoothScroll from "@/components/SmoothScroll";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

const spaceGrotesk = Space_Grotesk({
  subsets: ["latin"],
  variable: "--font-display",
  display: "swap",
  weight: ["500", "600", "700"],
});

export const metadata: Metadata = {
  // Canonical production domain (www). Individual routes set their own
  // titles/canonicals; file-convention icons (app/icon.png, app/favicon.ico,
  // app/apple-icon.png) supply the favicon — do NOT also set metadata.icons
  // here or the two conventions conflict.
  metadataBase: new URL("https://www.hoodcitizens.xyz"),
  title: "Hood Citizens | Built on Robinhood Chain",
  description:
    "A community-first collection of 3,333 Hood Citizens built on Robinhood Chain. Free, public mint — one Citizen per wallet.",
  applicationName: "Hood Citizens",
  keywords: [
    "Hood Citizens",
    "Robinhood Chain",
    "NFT",
    "Free Mint",
    "Web3",
    "Community",
  ],
  alternates: {
    canonical: "/",
  },
  openGraph: {
    siteName: "Hood Citizens",
    title: "Hood Citizens | Built on Robinhood Chain",
    description:
      "A community-first collection of 3,333 Hood Citizens built on Robinhood Chain. Free, public mint.",
    type: "website",
    locale: "en_US",
    url: "/",
    images: [{ url: "/images/logo.png", width: 400, height: 400, alt: "Hood Citizens" }],
  },
  twitter: {
    card: "summary_large_image",
    site: "@hoodcitizens",
    creator: "@hoodcitizens",
    title: "Hood Citizens | Built on Robinhood Chain",
    description:
      "A community-first collection of 3,333 Hood Citizens built on Robinhood Chain.",
    images: ["/images/logo.png"],
  },
};

export const viewport: Viewport = {
  themeColor: "#050505",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${inter.variable} ${spaceGrotesk.variable}`}>
      <body className="font-sans antialiased">
        <SmoothScroll>{children}</SmoothScroll>
      </body>
    </html>
  );
}
