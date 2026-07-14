import type { Metadata } from "next";
import LegalLayout from "@/components/LegalLayout";

export const metadata: Metadata = {
  title: "Mint Disclaimer — Hood Citizens",
  description: "Important information about the Hood Citizens mint.",
};

export default function MintDisclaimerPage() {
  return (
    <LegalLayout title="Mint Disclaimer">
      <p>
        Please read the following before interacting with the Hood Citizens
        mint. By participating, you acknowledge and accept these points.
      </p>

      <ul>
        <li>Hood Citizens is a digital collectible project.</li>
        <li>A GTD WL application does not automatically guarantee approval.</li>
        <li>
          Approved wallets receive access under the announced mint conditions.
        </li>
        <li>Public mint depends on remaining supply.</li>
        <li>Users must verify that they are using official links.</li>
        <li>
          <strong>
            Hood Citizens will never ask for a seed phrase or private key.
          </strong>
        </li>
        <li>Digital collectibles may have no resale value.</li>
        <li>Nothing on this website is financial advice.</li>
        <li>The project is not affiliated with Robinhood Markets, Inc.</li>
      </ul>

      <h2>Fees</h2>
      <p>
        Claiming a Citizen is free. Users only cover the standard Robinhood Chain
        network transaction fee. One wallet can mint a maximum of one Hood
        Citizen.
      </p>

      <h2>Security</h2>
      <p>
        Official mint details and links are announced through the official Hood
        Citizens X account. Always verify you are on an official channel before
        connecting a wallet or signing any transaction.
      </p>
    </LegalLayout>
  );
}
