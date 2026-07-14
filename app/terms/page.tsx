import type { Metadata } from "next";
import LegalLayout from "@/components/LegalLayout";

export const metadata: Metadata = {
  title: "Terms — Hood Citizens",
  description: "Terms of use for the Hood Citizens website.",
};

export default function TermsPage() {
  return (
    <LegalLayout title="Terms">
      <p>
        These terms govern your use of the Hood Citizens website. By accessing
        or using the site, you agree to them. If you do not agree, please do not
        use the site.
      </p>

      <h2>Nature of the project</h2>
      <p>
        Hood Citizens is an independent community project centred on a digital
        collectible collection. It is not affiliated with Robinhood Markets, Inc.
        Nothing on this site is an offer of securities or investment advice.
      </p>

      <h2>Use of the site</h2>
      <ul>
        <li>You are responsible for the wallet and information you submit.</li>
        <li>You must verify official links before connecting a wallet.</li>
        <li>
          You may not use the site for unlawful activity or attempt to disrupt
          its operation.
        </li>
      </ul>

      <h2>GTD WL application</h2>
      <ul>
        <li>
          Community tasks and applications are reviewed manually; submission does
          not guarantee approval.
        </li>
        <li>One wallet can mint a maximum of one Hood Citizen.</li>
        <li>
          Mint conditions, including the GTD and public mint timing, may be
          announced or updated through official channels.
        </li>
        <li>
          Duplicate submissions, spam, or attempts to abuse the application
          process may be rejected at our discretion.
        </li>
      </ul>

      <h2>No guarantees</h2>
      <p>
        Submitting a GTD WL application does not guarantee approval or a mint.
        Digital collectibles may have no resale value. The site is provided on an
        &quot;as is&quot; basis without warranties of any kind.
      </p>

      <h2>Changes</h2>
      <p>
        These terms may be updated from time to time. Continued use of the site
        after changes constitutes acceptance of the updated terms.
      </p>
    </LegalLayout>
  );
}
