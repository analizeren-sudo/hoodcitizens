import type { Metadata } from "next";
import LegalLayout from "@/components/LegalLayout";

export const metadata: Metadata = {
  title: "Privacy — Hood Citizens",
  description: "How the Hood Citizens website handles the information you submit.",
};

export default function PrivacyPage() {
  return (
    <LegalLayout title="Privacy">
      <p>
        This page explains what information the Hood Citizens website collects
        and how it is used. We aim to collect as little as possible.
      </p>

      <h2>Information you provide</h2>
      <p>
        The GTD WL application form collects only the fields you enter:
      </p>
      <ul>
        <li>
          <strong>X username</strong> — to identify your community account.
        </li>
        <li>
          <strong>EVM wallet address</strong> — the wallet considered for GTD WL
          access.
        </li>
        <li>
          <strong>Tweet link</strong> — a public post link you submit for review.
        </li>
        <li>
          <strong>Comment link</strong> — a public comment link you submit for
          review.
        </li>
      </ul>
      <p>
        This information is used only to review community task completion for GTD
        WL consideration.
      </p>

      <h2>What we do not do</h2>
      <ul>
        <li>We do not ask for a seed phrase or private key — ever.</li>
        <li>We do not sell your information.</li>
        <li>
          We cannot read your private social activity; task completion is
          reviewed manually from the links you provide.
        </li>
      </ul>

      <h2>Third parties</h2>
      <p>
        Links to external services (such as X) are governed by their own privacy
        policies. Please review them separately.
      </p>

      <h2>Contact</h2>
      <p>
        For privacy questions, reach out through the official Hood Citizens X
        account.
      </p>
    </LegalLayout>
  );
}
