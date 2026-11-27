import { PiFinanceLedger } from "@/components/pi-finance-ledger";
import { protectPage } from "@/lib/auth/page-access";

export default async function PiFinanceLedgerPage() {
  await protectPage("finance.ledger.view");
  return <PiFinanceLedger />;
}
