import { getApps, initializeApp } from "firebase/app";
import type { MessagePayload, Messaging, Unsubscribe } from "firebase/messaging";
import { registerWebPushToken, removeWebPushToken, type WebPushAudience } from "@/lib/api/web-push";

const INSTALLATION_ID_KEY = "cooldesk.web-push-installation-id";
const DISABLED_KEY = "cooldesk.web-push-disabled";
const FIREBASE_APP_NAME = "cooldesk-web-push";

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY ?? "",
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN ?? "",
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ?? "",
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET ?? "",
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID ?? "",
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID ?? "",
};

// Optional: without it the Firebase SDK uses its built-in default key, which works with FCM.
const vapidKey = process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY ?? "";

export function isWebPushConfigured(): boolean {
  return Boolean(
    firebaseConfig.apiKey &&
    firebaseConfig.authDomain &&
    firebaseConfig.projectId &&
    firebaseConfig.messagingSenderId &&
    firebaseConfig.appId,
  );
}

export function isWebPushDisabled(): boolean {
  return typeof window !== "undefined" && window.localStorage.getItem(DISABLED_KEY) === "true";
}

export type WebPushStatus = "unsupported" | "blocked" | "off" | "on";

export function webPushStatus(): WebPushStatus {
  if (typeof window === "undefined" || !isWebPushConfigured()) return "unsupported";
  if (!("Notification" in window) || !("serviceWorker" in navigator)) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  return Notification.permission === "granted" && !isWebPushDisabled() ? "on" : "off";
}

export const WEB_PUSH_CHANGED_EVENT = "cooldesk:web-push-changed";

function getInstallationId(): string {
  const existing = window.localStorage.getItem(INSTALLATION_ID_KEY);
  if (existing) return existing;

  const installationId = window.crypto.randomUUID();
  window.localStorage.setItem(INSTALLATION_ID_KEY, installationId);
  return installationId;
}

async function getMessagingContext(): Promise<{
  messaging: Messaging;
  serviceWorkerRegistration: ServiceWorkerRegistration;
  getToken: typeof import("firebase/messaging").getToken;
  deleteToken: typeof import("firebase/messaging").deleteToken;
  onMessage: typeof import("firebase/messaging").onMessage;
}> {
  if (!isWebPushConfigured()) throw new Error("Browser notifications are not configured.");
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) {
    throw new Error("This browser does not support service workers.");
  }

  const messagingSdk = await import("firebase/messaging");
  if (!(await messagingSdk.isSupported())) throw new Error("This browser does not support push notifications.");

  const app = getApps().find((candidate) => candidate.name === FIREBASE_APP_NAME)
    ?? initializeApp(firebaseConfig, FIREBASE_APP_NAME);
  const serviceWorkerRegistration = await navigator.serviceWorker.register("/firebase-messaging-sw.js", {
    scope: "/",
    updateViaCache: "none",
  });

  return {
    messaging: messagingSdk.getMessaging(app),
    serviceWorkerRegistration,
    getToken: messagingSdk.getToken,
    deleteToken: messagingSdk.deleteToken,
    onMessage: messagingSdk.onMessage,
  };
}

export async function synchronizeWebPushRegistration(audience: WebPushAudience): Promise<boolean> {
  if (typeof window === "undefined" || !("Notification" in window)) return false;
  if (Notification.permission !== "granted" || isWebPushDisabled()) return false;

  const { messaging, serviceWorkerRegistration, getToken } = await getMessagingContext();
  const token = await getToken(messaging, { serviceWorkerRegistration, ...(vapidKey ? { vapidKey } : {}) });
  await registerWebPushToken(audience, token, getInstallationId());
  return true;
}

export async function enableWebPush(audience: WebPushAudience): Promise<NotificationPermission> {
  if (typeof window === "undefined" || !("Notification" in window)) {
    throw new Error("This browser does not support notifications.");
  }

  const permission = Notification.permission === "granted"
    ? "granted"
    : await Notification.requestPermission();
  if (permission !== "granted") return permission;

  window.localStorage.removeItem(DISABLED_KEY);
  await synchronizeWebPushRegistration(audience);
  return permission;
}

export async function disableWebPush(audience: WebPushAudience): Promise<void> {
  window.localStorage.setItem(DISABLED_KEY, "true");
  const installationId = window.localStorage.getItem(INSTALLATION_ID_KEY);
  if (installationId) await removeWebPushToken(audience, installationId);

  try {
    const { messaging, deleteToken } = await getMessagingContext();
    await deleteToken(messaging);
  } catch {
    // The server registration is already removed; the browser token will be replaced on the next opt-in.
  }
}

export async function subscribeToForegroundMessages(
  handler: (payload: MessagePayload) => void,
): Promise<Unsubscribe> {
  const { messaging, onMessage } = await getMessagingContext();
  return onMessage(messaging, handler);
}

export function unregisterWebPushInstallation(audience: WebPushAudience): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  const installationId = window.localStorage.getItem(INSTALLATION_ID_KEY);
  if (!installationId) return Promise.resolve();
  return removeWebPushToken(audience, installationId).then(() => undefined);
}
