"use client";

import { useState, useTransition } from "react";

import { startAiCheckoutAction, startShopCheckoutAction } from "../actions";

/** Starts the existing checkout action (which checks the role and rebuilds the price on the server) and leaves for Wayl. */
export function ConfirmButton({ product, plan, storeId, tenantId, disabled, label, notReady }: { product: "AI" | "MCP" | "CREDITS" | "SHOP"; plan: string; storeId: string | null; tenantId: string; disabled: boolean; label: string; notReady: string }) {
  const [pending, start] = useTransition();
  // Stays true after a successful checkout so the button stays off while the browser leaves for Wayl.
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function go() {
    setError(null);
    start(async () => {
      const r = product === "SHOP" ? await startShopCheckoutAction(storeId ?? "", plan) : await startAiCheckoutAction(product, plan, tenantId);
      if (r.ok) {
        setLeaving(true);
        window.location.href = r.url;
      } else {
        setError(r.error);
      }
    });
  }

  return (
    <>
      {disabled && <p className="gm-note warn" style={{ marginTop: 12 }}>{notReady}</p>}
      <button type="button" className="gm-btn block gm-pay-go" disabled={disabled || pending || leaving} onClick={go}>
        {label}
      </button>
      {error && <p className="gm-err">{error}</p>}
    </>
  );
}
