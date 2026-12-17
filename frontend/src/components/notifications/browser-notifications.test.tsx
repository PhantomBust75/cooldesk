import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { vi, describe, it, expect, afterEach } from "vitest";
import { SnackbarProvider } from "notistack";
import { BrowserNotificationsToggle } from "./browser-notifications";
import * as webPush from "@/lib/web-push";

vi.mock("@/lib/web-push", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/web-push")>();
  return { ...actual, webPushStatus: vi.fn(), enableWebPush: vi.fn(), disableWebPush: vi.fn() };
});

function renderToggle() {
  return render(
    <SnackbarProvider>
      <BrowserNotificationsToggle audience="user" />
    </SnackbarProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("BrowserNotificationsToggle", () => {
  it("is hidden when the browser cannot receive notifications", () => {
    vi.mocked(webPush.webPushStatus).mockReturnValue("unsupported");
    const { container } = renderToggle();
    expect(container.textContent).toBe("");
  });

  it("turns notifications on and reports it", async () => {
    vi.mocked(webPush.webPushStatus).mockReturnValueOnce("off").mockReturnValue("on");
    vi.mocked(webPush.enableWebPush).mockResolvedValue("granted");
    const changed = vi.fn();
    window.addEventListener(webPush.WEB_PUSH_CHANGED_EVENT, changed);

    renderToggle();
    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));

    await waitFor(() => expect(screen.getByText("Browser notifications are on")).toBeTruthy());
    expect(webPush.enableWebPush).toHaveBeenCalledWith("user");
    expect(changed).toHaveBeenCalled();
    window.removeEventListener(webPush.WEB_PUSH_CHANGED_EVENT, changed);
  });

  it("turns notifications off", async () => {
    vi.mocked(webPush.webPushStatus).mockReturnValueOnce("on").mockReturnValue("off");
    vi.mocked(webPush.disableWebPush).mockResolvedValue(undefined);

    renderToggle();
    fireEvent.click(screen.getByRole("button", { name: "Turn off" }));

    await waitFor(() => expect(screen.getByText("Browser notifications are off")).toBeTruthy());
    expect(webPush.disableWebPush).toHaveBeenCalledWith("user");
  });

  it("explains how to unblock and offers no button", () => {
    vi.mocked(webPush.webPushStatus).mockReturnValue("blocked");
    renderToggle();
    expect(screen.getByText(/blocked for this site/)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
