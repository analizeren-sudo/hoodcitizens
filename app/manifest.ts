import type { MetadataRoute } from "next";

/**
 * Web app manifest. Icons point at the App-Router file-convention icons
 * (app/icon.png, app/apple-icon.png), which Next serves at these URLs.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Hood Citizens",
    short_name: "Hood Citizens",
    description:
      "A community-first collection of 3,333 Hood Citizens built on Robinhood Chain.",
    start_url: "/",
    display: "standalone",
    background_color: "#000000",
    theme_color: "#c8ff00",
    icons: [
      { src: "/icon.png", sizes: "256x256", type: "image/png" },
      {
        src: "/apple-icon.png",
        sizes: "180x180",
        type: "image/png",
        purpose: "any",
      },
    ],
  };
}
