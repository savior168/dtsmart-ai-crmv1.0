import Link from "next/link";
import { redirect } from "next/navigation";
import { PiExchangeRates } from "@/components/pi-exchange-rates";
import { PiPaymentAccounts } from "@/components/pi-payment-accounts";
import { PiShipmentPolicySettings } from "@/components/pi-shipment-policy-settings";
import { hasPermission } from "@/lib/auth/current-user";
import { protectAnyPage } from "@/lib/auth/page-access";

export default async function FinanceSettingsPage({ searchParams }: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const { account } = await protectAnyPage(["pi.rates.view", "pi.accounts.view"]);
  const canViewRates = hasPermission(account, "pi.rates.view");
  const canViewAccounts = hasPermission(account, "pi.accounts.view");
  const requested = (await searchParams).tab;
  const tab = requested === "accounts" || requested === "rates" || requested === "shipment"
    ? requested : canViewRates ? "rates" : "accounts";
  if (tab === "rates" && !canViewRates || tab === "accounts" && !canViewAccounts
    || tab === "shipment" && account.role !== "ADMIN") {
    redirect("/access-denied");
  }
  return <div>
    <div className="mx-auto max-w-[1500px] px-4 pt-5 lg:px-6">
      <h1 className="text-xl font-semibold text-slate-900">财务设置</h1>
      <nav aria-label="财务设置子页签" className="mt-3 flex gap-5 border-b border-slate-200 text-sm">
        {canViewRates ? <Link href="/finance/settings?tab=rates" aria-current={tab === "rates" ? "page" : undefined}
          className={`border-b-2 px-1 py-2 ${tab === "rates" ? "border-blue-600 font-semibold text-blue-700" : "border-transparent text-slate-600"}`}>汇率设置</Link> : null}
        {canViewAccounts ? <Link href="/finance/settings?tab=accounts" aria-current={tab === "accounts" ? "page" : undefined}
          className={`border-b-2 px-1 py-2 ${tab === "accounts" ? "border-blue-600 font-semibold text-blue-700" : "border-transparent text-slate-600"}`}>收款账户</Link> : null}
        {account.role === "ADMIN" ? <Link href="/finance/settings?tab=shipment" aria-current={tab === "shipment" ? "page" : undefined}
          className={`border-b-2 px-1 py-2 ${tab === "shipment" ? "border-blue-600 font-semibold text-blue-700" : "border-transparent text-slate-600"}`}>出货规则</Link> : null}
      </nav>
    </div>
    {tab === "rates" ? <PiExchangeRates canManage={hasPermission(account, "pi.rates.manage")} />
      : tab === "accounts" ? <PiPaymentAccounts canManage={hasPermission(account, "pi.accounts.manage")} />
        : <PiShipmentPolicySettings />}
  </div>;
}
