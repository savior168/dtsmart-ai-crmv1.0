import { SupplierReturnsView } from "@/components/supplier-returns-view";
import { protectPage } from "@/lib/auth/page-access";
import { hasPermission } from "@/lib/auth/current-user";

export default async function SupplierReturnsPage() {
  const { account } = await protectPage("suppliers.returns.view");
  return <SupplierReturnsView
    canManage={hasPermission(account, "suppliers.returns.manage")
      && hasPermission(account, "stock.update") && hasPermission(account, "stock.procurement.edit")}
    canCredit={hasPermission(account, "suppliers.returns.credit")}
  />;
}
