import { SupplierReturnsView } from "@/components/supplier-returns-view";
import { protectPage } from "@/lib/auth/page-access";
import { hasPermission } from "@/lib/auth/current-user";
import { redirect } from "next/navigation";

export default async function SupplierReturnsPage() {
  const { account } = await protectPage("suppliers.returns.view");
  if (account.role === "SALES" || account.role === "ORDER_CLERK") redirect("/access-denied");
  return <SupplierReturnsView
    canManage={account.role === "WAREHOUSE" || account.role === "ADMIN"
      ? hasPermission(account, "suppliers.returns.manage") && hasPermission(account, "stock.update")
        && hasPermission(account, "stock.procurement.edit") : false}
    canCredit={account.role === "FINANCE" || account.role === "ADMIN"
      ? hasPermission(account, "suppliers.returns.credit") : false}
  />;
}
