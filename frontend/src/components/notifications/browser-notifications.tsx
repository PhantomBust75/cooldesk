"use client";

import { useQueryClient } from "@tanstack/react-query";
import { BellRing } from "lucide-react";
import { useSnackbar } from "notistack";
import { useEffect, useState } from "react";
import type { WebPushAudience } from "@/lib/api/web-push";
import {
  WEB_PUSH_CHANGED_EVENT,
  disableWebPush,
  enableWebPush,
  subscribeToForegroundMessages,
  synchronizeWebPushRegistration,
  webPushStatus,
  type WebPushStatus,
} from "@/lib/web-push";

// Keeps this browser registered for the signed-in account and shows alerts that arrive while the tab is open
// (the browser only pops system notifications when CoolDesk is in the background).
export function WebPushBridge({ audience, enabled }: { audience: WebPushAudience; enabled: boolean }) {
  const queryClient = useQueryClient();
  const { enqueueSnackbar } = useSnackbar();
  const [changes, setChanges] = useState<number>(0);

  useEffect(() => {
    const onChange = () => setChanges((value) => value + 1);
    window.addEventListener(WEB_PUSH_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(WEB_PUSH_CHANGED_EVENT, onChange);
  }, []);

  useEffect(() => {
    if (!enabled || webPushStatus() !== "on") return;
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;

    synchronizeWebPushRegistration(audience).catch(() => undefined);
    subscribeToForegroundMessages((payload) => {
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
      const title = payload.notification?.title;
      if (title) enqueueSnackbar(title, { variant: "info" });
    })
      .then((stop) => {
        if (cancelled) stop();
        else unsubscribe = stop;
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [audience, enabled, changes, queryClient, enqueueSnackbar]);

  return null;
}

const COPY: Record<Exclude<WebPushStatus, "unsupported">, string> = {
  on: "Alerts appear on this computer even when CoolDesk is closed.",
  off: "Get an alert on this computer when something needs you.",
  blocked: "Notifications are blocked for this site. Allow them in your browser settings.",
};

export function BrowserNotificationsToggle({ audience }: { audience: WebPushAudience }) {
  const { enqueueSnackbar } = useSnackbar();
  // Rendered only inside the open drawer, never on the server, so the browser can be read right away.
  const [status, setStatus] = useState<WebPushStatus>(() => webPushStatus());
  const [busy, setBusy] = useState<boolean>(false);

  if (status === "unsupported") return null;

  async function toggle() {
    setBusy(true);
    try {
      if (status === "on") {
        await disableWebPush(audience);
        enqueueSnackbar("Browser notifications turned off", { variant: "success" });
      } else {
        const permission = await enableWebPush(audience);
        if (permission === "granted") enqueueSnackbar("Browser notifications turned on", { variant: "success" });
      }
    } catch (error) {
      enqueueSnackbar(error instanceof Error ? error.message : "Could not change browser notifications", {
        variant: "error",
      });
    } finally {
      setStatus(webPushStatus());
      setBusy(false);
      window.dispatchEvent(new Event(WEB_PUSH_CHANGED_EVENT));
    }
  }

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: "12px",
        padding: "12px 20px",
        borderBottom: "1px solid #E5E5E5",
        backgroundColor: "#FAFAFA",
      }}
    >
      <BellRing size={16} strokeWidth={1.5} color="#525252" style={{ flexShrink: 0 }} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: "13px", fontWeight: 500, color: "#171717" }}>
          Browser notifications {status === "on" ? "are on" : "are off"}
        </div>
        <div style={{ fontSize: "12px", color: "#737373", lineHeight: 1.4 }}>{COPY[status]}</div>
      </div>
      {status !== "blocked" ? (
        <button
          type="button"
          onClick={toggle}
          disabled={busy}
          style={{
            flexShrink: 0,
            padding: "6px 12px",
            borderRadius: "8px",
            fontSize: "12px",
            fontWeight: 500,
            cursor: busy ? "default" : "pointer",
            opacity: busy ? 0.6 : 1,
            border: status === "on" ? "1px solid #E5E5E5" : "1px solid #0A0A0A",
            backgroundColor: status === "on" ? "#fff" : "#0A0A0A",
            color: status === "on" ? "#404040" : "#fff",
          }}
        >
          {status === "on" ? "Turn off" : "Turn on"}
        </button>
      ) : null}
    </div>
  );
}
