"use client";

import { useEffect, useState } from "react";

type Policy = { allow_partial_paid_handoff: boolean; updated_at: string };

export function PiShipmentPolicySettings() {
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    void fetch("/api/finance/shipment-policy", { cache: "no-store" })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "出货规则加载失败");
        setPolicy(body.policy);
      }).catch((cause) => setError(cause instanceof Error ? cause.message : "出货规则加载失败"));
  }, []);

  async function update(allow: boolean) {
    if (!policy || busy) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/finance/shipment-policy", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ allow_partial_paid_handoff: allow, expected_updated_at: policy.updated_at }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "出货规则保存失败");
      setPolicy(body.policy);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "出货规则保存失败"); }
    finally { setBusy(false); }
  }

  return <section className="mx-auto max-w-[1500px] px-4 py-5 lg:px-6">
    <div className="rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="font-semibold">部分到账出货规则</h2>
      <p className="mt-1 text-sm text-slate-600">只适用于本功能上线后新建的 PI。历史 PI 仍按原流程；零有效回款始终不可交货代。</p>
      {policy ? <label className="mt-4 flex items-center gap-3 text-sm">
        <input type="checkbox" checked={policy.allow_partial_paid_handoff} disabled={busy}
          onChange={(event) => void update(event.target.checked)} />
        允许部分到账时，在有效回款覆盖累计已交及本批货值的范围内交货代
      </label> : <p className="mt-4 text-sm text-slate-500">正在加载出货规则…</p>}
      <p className="mt-2 text-xs text-slate-500">关闭后，新 PI 须足额到账才能交货代；已交货记录不追溯撤销。每次变更记录管理员和操作时间。</p>
      {error ? <p role="alert" className="mt-3 text-sm text-rose-700">{error}</p> : null}
    </div>
  </section>;
}
