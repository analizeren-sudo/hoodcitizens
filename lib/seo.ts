import type { Metadata } from "next";

/**
 * Build per-route metadata with a consistent canonical (www) URL, Open Graph
 * and Twitter card. `path` is a site-relative path ("/about"); metadataBase in
 * app/layout resolves it against https://www.hoodcitizens.xyz.
 */
export function pageMetadata(opts: {
  title: string;
  description: string;
  path: string;
}): Metadata {
  const { title, description, path } = opts;
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: {
      siteName: "Hood Citizens",
      title,
      description,
      type: "website",
      locale: "en_US",
      url: path,
      images: [
        { url: "/images/logo.png", width: 400, height: 400, alt: "Hood Citizens" },
      ],
    },
    twitter: {
      card: "summary_large_image",
      site: "@hoodcitizens",
      creator: "@hoodcitizens",
      title,
      description,
      images: ["/images/logo.png"],
    },
  };
}
