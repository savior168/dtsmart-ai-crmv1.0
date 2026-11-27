import { SupplierReturnsView } from "@/components/supplier-returns-view";
import { protectPage } from "@/lib/auth/page-access";

export default async function FinanceSupplierReturnsPage() {
  await protectPage("suppliers.returns.credit");
  return <SupplierReturnsView canManage={false} canCredit />;
}
