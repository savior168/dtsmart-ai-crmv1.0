import { SupplierReturnsView } from "@/components/supplier-returns-view";
import { hasPermission } from "@/lib/auth/current-user";
import { protectPage } from "@/lib/auth/page-access";

export default async function FinanceSupplierReturnsPage() {
  const { account } = await protectPage("suppliers.returns.view");
  return <SupplierReturnsView canManage={false}
    canCredit={hasPermission(account, "suppliers.returns.credit")} />;
}
