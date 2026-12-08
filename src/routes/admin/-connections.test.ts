// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createElement, useEffect, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AutomationPolicy } from "@/features/agent-api/automation";
import type { ConnectionKey } from "@/features/agent-api/components/browser-client";

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  user: { role: "admin", isSuperAdmin: true },
}));
const policy: AutomationPolicy = {
  mode: "api",
  generation: 2,
};
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => () => ({
    useRouteContext: () => ({ session: { user: mocks.user } }),
  }),
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_target, key) => () => String(key) }),
}));
vi.mock("@/features/agent-api/components/browser-client", () => ({
  connectionRequest: mocks.request,
  ConnectionError: class ConnectionError extends Error {},
}));
vi.mock("@/features/agent-api/components/automation-mode-control", () => ({
  AutomationModeControl: ({
    onPolicyChange,
  }: {
    onPolicyChange: (current: AutomationPolicy) => void;
  }) => {
    useEffect(() => onPolicyChange(policy), [onPolicyChange]);
    return createElement("div", { "data-testid": "mode-control" });
  },
  automationModeLabel: (mode: string) => mode,
}));
vi.mock("@/features/agent-api/components/article-approval-panel", () => ({
  ArticleApprovalPanel: () =>
    createElement("div", { "data-testid": "approval-panel" }),
}));
vi.mock("@/components/ui/select", () => ({
  Select: ({ children, ...props }: { children: ReactNode }) =>
    createElement("select", props, children),
}));
import { ConnectionsPage } from "./connections";

const key: ConnectionKey = {
  id: "key-1",
  name: "Writer",
  prefix: "afk_test",
  scopes: ["posts:read"],
  createdAt: 1,
  expiresAt: null,
  revokedAt: null,
  lastUsedAt: null,
  binding: { mode: "api", generation: 2 },
};
const receiptId = "f8800d3f-b03c-4502-9757-ae73ff1456e2";
beforeEach(() => {
  mocks.user = { role: "admin", isSuperAdmin: true };
  mocks.request.mockReset();
  sessionStorage.clear();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  mocks.request.mockImplementation(async (path: string) => {
    if (path === "/connections/keys") return [key];
    throw new Error(`Unexpected request: ${path}`);
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Agent connection management", () => {
  it("distinguishes permanent expiry from a never-used connection", async () => {
    render(createElement(ConnectionsPage));
    await screen.findByText("Writer");
    expect(screen.getByText(/connections_expires/).textContent).toContain(
      "connections_expiry_permanent",
    );
    expect(screen.getByText(/connections_expires/).textContent).toContain(
      "connections_never",
    );
    expect(screen.getByText("connections_active")).toBeTruthy();
  });

  it("submits permanent expiry without a finite value and keeps scopes read-only by default", async () => {
    mocks.request.mockImplementation(async (path: string, method?: string) => {
      if (path === "/connections/keys" && method === "POST")
        return { key, token: "secret-once" };
      if (path === "/connections/keys") return [];
      throw new Error(path);
    });
    render(createElement(ConnectionsPage));
    fireEvent.change(screen.getByLabelText("connections_name"), {
      target: { value: "Writer" },
    });
    fireEvent.change(screen.getByLabelText("connections_lifetime"), {
      target: { value: "permanent" },
    });
    await waitFor(() =>
      expect(
        (
          screen.getByRole("button", {
            name: "connections_create_key",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "connections_create_key" }),
    );
    await screen.findByDisplayValue("secret-once");
    expect(mocks.request).toHaveBeenCalledWith(
      "/connections/keys",
      "POST",
      expect.objectContaining({
        expiresIn: { unit: "permanent" },
        scopes: ["posts:read", "taxonomy:read"],
      }),
    );
    expect(
      sessionStorage.getItem("agent-connection-pending-receipt"),
    ).toBeTruthy();
    expect(
      sessionStorage.getItem("agent-connection-pending-receipt"),
    ).not.toContain("secret-once");
  }, 15000);

  it("enforces converted custom lifetime limits and whole numbers", async () => {
    render(createElement(ConnectionsPage));
    fireEvent.change(screen.getByLabelText("connections_name"), {
      target: { value: "Writer" },
    });
    fireEvent.change(screen.getByLabelText("connections_lifetime"), {
      target: { value: "custom" },
    });
    fireEvent.change(screen.getByLabelText("connections_expiry_custom_unit"), {
      target: { value: "years" },
    });
    const amount = screen.getByLabelText(
      "connections_expiry_custom_value",
    ) as HTMLInputElement;
    expect(amount.max).toBe("100");
    for (const value of ["101", "1.5", "0", ""]) {
      fireEvent.change(amount, { target: { value } });
      expect(
        (
          screen.getByRole("button", {
            name: "connections_create_key",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(true);
    }
    fireEvent.change(amount, { target: { value: "100" } });
    await waitFor(() =>
      expect(
        (
          screen.getByRole("button", {
            name: "connections_create_key",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false),
    );
  });

  it("keeps a found lost receipt until cancellation is confirmed", async () => {
    sessionStorage.setItem("agent-connection-pending-receipt", receiptId);
    mocks.request.mockImplementation(async (path: string, method?: string) => {
      if (path === "/connections/keys") return [key];
      if (path === `/connections/receipts/${receiptId}`)
        return { state: "issued", key };
      if (
        path === `/connections/receipts/${receiptId}/cancel` &&
        method === "POST"
      )
        return { state: "cancelled", requestId: receiptId };
      throw new Error(path);
    });
    render(createElement(ConnectionsPage));
    fireEvent.click(
      await screen.findByRole("button", { name: "connections_check_receipt" }),
    );
    await screen.findByText("connections_receipt_found");
    expect(sessionStorage.getItem("agent-connection-pending-receipt")).toBe(
      receiptId,
    );
    expect(
      (
        screen.getByRole("button", {
          name: "connections_create_key",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    fireEvent.click(
      screen.getByRole("button", { name: "connections_cancel_receipt" }),
    );
    await waitFor(() =>
      expect(
        sessionStorage.getItem("agent-connection-pending-receipt"),
      ).toBeNull(),
    );
  });

  it("offers demoted owners only their own connection recovery controls", async () => {
    mocks.user = { role: "user", isSuperAdmin: false };
    render(createElement(ConnectionsPage));
    await screen.findByText("Writer");
    expect(screen.getByText("connections_browser_only")).toBeTruthy();
    expect(screen.getByText("automation_connection_unverified")).toBeTruthy();
    expect(screen.queryByTestId("mode-control")).toBeNull();
    expect(screen.queryByTestId("approval-panel")).toBeNull();
    expect(screen.queryByRole("link", { name: "connections_docs" })).toBeNull();
    expect(screen.queryByLabelText("connections_api_url")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "connections_create_key" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "connections_revoke" }),
    ).toBeTruthy();
    expect(
      mocks.request.mock.calls.every(([path]) => path === "/connections/keys"),
    ).toBe(true);
  });
});
