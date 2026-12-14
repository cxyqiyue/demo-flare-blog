// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { createElement, type ReactNode, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AutomationPolicy } from "@/features/agent-api/automation";
import type {
  ConnectionKey,
  ConnectionPairing,
} from "@/features/agent-api/components/browser-client";

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  user: { role: "admin", isSuperAdmin: true },
  onPolicyChange: (_current: AutomationPolicy) => {},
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
    useEffect(() => {
      mocks.onPolicyChange = onPolicyChange;
      onPolicyChange(policy);
    }, [onPolicyChange]);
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
const pairing: ConnectionPairing = {
  id: "pairing-1",
  name: "Writer",
  scopes: ["posts:read"],
  lifetimeDays: 30,
  state: "pending",
  createdAt: 1,
  expiresAt: Date.now() + 60_000,
  claimedAt: null,
  keyId: null,
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}
async function createPairing() {
  render(createElement(ConnectionsPage));
  fireEvent.change(screen.getByLabelText("connections_name"), {
    target: { value: "Writer" },
  });
  const create = screen.getByRole("button", {
    name: "connections_create_pairing",
  }) as HTMLButtonElement;
  await waitFor(() => expect(create.disabled).toBe(false));
  fireEvent.click(create);
  const cancel = await screen.findByRole("button", {
    name: "connections_cancel_pairing",
  });
  await waitFor(() => expect(create.disabled).toBe(false));
  return cancel as HTMLButtonElement;
}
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
  vi.unstubAllGlobals();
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

  it("disables pairing cancellation while pending and sends only one DELETE", async () => {
    const cancellation = deferred<ConnectionPairing>();
    mocks.request.mockImplementation((path: string, method?: string) => {
      if (path === "/connections/keys") return Promise.resolve([key]);
      if (path === "/connections/pairings" && method === "POST")
        return Promise.resolve({ pairing, code: "pair-code" });
      if (path === `/connections/pairings/${pairing.id}` && method === "DELETE")
        return cancellation.promise;
      throw new Error(path);
    });
    const cancel = await createPairing();
    fireEvent.click(cancel);
    expect(cancel.disabled).toBe(true);
    fireEvent.click(cancel);
    expect(
      mocks.request.mock.calls.filter(([, method]) => method === "DELETE"),
    ).toHaveLength(1);
    await act(async () => {
      cancellation.resolve({ ...pairing, state: "cancelled" });
      await cancellation.promise;
    });
    expect(screen.getByText("connections_state_cancelled")).toBeTruthy();
    expect(screen.queryByText("pair-code")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "connections_cancel_pairing" }),
    ).toBeNull();
    expect(
      (
        screen.getByRole("button", {
          name: "connections_create_pairing",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
  });

  it("restores pairing cancellation after rejection and allows retry", async () => {
    const cancellation = deferred<ConnectionPairing>();
    let attempts = 0;
    mocks.request.mockImplementation((path: string, method?: string) => {
      if (path === "/connections/keys") return Promise.resolve([key]);
      if (path === "/connections/pairings" && method === "POST")
        return Promise.resolve({ pairing, code: "pair-code" });
      if (
        path === `/connections/pairings/${pairing.id}` &&
        method === "DELETE"
      ) {
        attempts += 1;
        return attempts === 1
          ? cancellation.promise
          : Promise.resolve({ ...pairing, state: "cancelled" });
      }
      throw new Error(path);
    });
    const cancel = await createPairing();
    fireEvent.click(cancel);
    expect(cancel.disabled).toBe(true);
    await act(async () => {
      cancellation.reject(new Error("cancel failed"));
      await cancellation.promise.catch(() => {});
    });
    expect(cancel.disabled).toBe(false);
    expect(screen.getByRole("alert").textContent).toBe("connections_error");
    expect(screen.getByText("pair-code")).toBeTruthy();
    fireEvent.click(cancel);
    await screen.findByText("connections_state_cancelled");
    expect(attempts).toBe(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("ignores a pending pairing refresh that resolves after cancellation", async () => {
    const refresh = deferred<ConnectionPairing>();
    mocks.request.mockImplementation((path: string, method?: string) => {
      if (path === "/connections/keys") return Promise.resolve([key]);
      if (path === "/connections/pairings" && method === "POST")
        return Promise.resolve({ pairing, code: "pair-code" });
      if (path === `/connections/pairings/${pairing.id}`)
        return method === "DELETE"
          ? Promise.resolve({ ...pairing, state: "cancelled" })
          : refresh.promise;
      throw new Error(path);
    });
    const cancel = await createPairing();
    const pairingRefresh = cancel.parentElement?.querySelector("button");
    expect(pairingRefresh).toBeTruthy();
    fireEvent.click(pairingRefresh as HTMLButtonElement);
    fireEvent.click(cancel);
    await screen.findByText("connections_state_cancelled");
    await act(async () => {
      refresh.resolve(pairing);
      await refresh.promise;
    });
    expect(screen.getByText("connections_state_cancelled")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "connections_cancel_pairing" }),
    ).toBeNull();
    expect(screen.queryByText("pair-code")).toBeNull();
  });

  it("ignores a late pairing cancellation after the policy generation changes", async () => {
    const cancellation = deferred<ConnectionPairing>();
    mocks.request.mockImplementation((path: string, method?: string) => {
      if (path === "/connections/keys") return Promise.resolve([key]);
      if (path === "/connections/pairings" && method === "POST")
        return Promise.resolve({ pairing, code: "pair-code" });
      if (path === `/connections/pairings/${pairing.id}` && method === "DELETE")
        return cancellation.promise;
      throw new Error(path);
    });
    const cancel = await createPairing();
    fireEvent.click(cancel);
    act(() => mocks.onPolicyChange({ mode: "api", generation: 3 }));
    expect(screen.queryByText("connections_pairing")).toBeNull();
    await act(async () => {
      cancellation.resolve({ ...pairing, state: "cancelled" });
      await cancellation.promise;
    });
    expect(screen.queryByText("connections_pairing")).toBeNull();
    expect(screen.queryByText("pair-code")).toBeNull();
    expect(
      (
        screen.getByRole("button", {
          name: "connections_create_pairing",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
  });

  it("resets copy feedback on failure and clears the error after a successful retry", async () => {
    const writeText = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("clipboard denied"))
      .mockResolvedValueOnce(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    mocks.request.mockImplementation(async (path: string, method?: string) => {
      if (path === "/connections/keys") return [key];
      if (path === "/connections/pairings" && method === "POST")
        return { pairing, code: "pair-code" };
      throw new Error(path);
    });
    await createPairing();
    fireEvent.click(screen.getByRole("button", { name: "connections_copy" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "connections_copied" }),
    );
    await screen.findByRole("alert");
    expect(
      screen.queryByRole("button", { name: "connections_copied" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "connections_copy" }));
    await screen.findByRole("button", { name: "connections_copied" });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(writeText.mock.calls).toEqual([
      ["pair-code"],
      ["pair-code"],
      ["pair-code"],
    ]);
  });

  it.each([
    "resolve",
    "reject",
  ] as const)("ignores a late copy %s after the policy replaces the pairing", async (outcome) => {
    const clipboard = deferred<void>();
    const writeText = vi.fn(() => clipboard.promise);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    let creates = 0;
    mocks.request.mockImplementation(async (path: string, method?: string) => {
      if (path === "/connections/keys") return [key];
      if (path === "/connections/pairings" && method === "POST") {
        creates += 1;
        return {
          pairing: { ...pairing, id: `pairing-${creates}` },
          code: `pair-code-${creates}`,
        };
      }
      throw new Error(path);
    });
    await createPairing();
    fireEvent.click(screen.getByRole("button", { name: "connections_copy" }));
    act(() => mocks.onPolicyChange({ mode: "api", generation: 3 }));
    fireEvent.click(
      screen.getByRole("button", { name: "connections_create_pairing" }),
    );
    await screen.findByText("pair-code-2");
    await act(async () => {
      if (outcome === "resolve") clipboard.resolve();
      else clipboard.reject(new Error("late clipboard denial"));
      await clipboard.promise.catch(() => {});
    });
    expect(
      screen.getByRole("button", { name: "connections_copy" }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "connections_copied" }),
    ).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(writeText).toHaveBeenCalledExactlyOnceWith("pair-code-1");
  });

  it("clears copy feedback when a copied pairing expires and a new code is created", async () => {
    vi.stubGlobal("navigator", {
      clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
    let creates = 0;
    mocks.request.mockImplementation(async (path: string, method?: string) => {
      if (path === "/connections/keys") return [key];
      if (path === "/connections/pairings" && method === "POST") {
        creates += 1;
        return {
          pairing: { ...pairing, id: `pairing-${creates}` },
          code: `pair-code-${creates}`,
        };
      }
      if (path === "/connections/pairings/pairing-1")
        return { ...pairing, state: "expired" };
      throw new Error(path);
    });
    const cancel = await createPairing();
    fireEvent.click(screen.getByRole("button", { name: "connections_copy" }));
    await screen.findByRole("button", { name: "connections_copied" });
    fireEvent.click(
      cancel.parentElement?.querySelector("button") as HTMLButtonElement,
    );
    await screen.findByText("connections_expired");
    expect(screen.queryByText("pair-code-1")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "connections_cancel_pairing" }),
    ).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "connections_create_pairing" }),
    );
    await screen.findByText("pair-code-2");
    expect(
      screen.getByRole("button", { name: "connections_copy" }),
    ).toBeTruthy();
  });

  it("retains an unknown receipt through lookup failures and a not-found response", async () => {
    sessionStorage.setItem("agent-connection-pending-receipt", receiptId);
    const lookup = deferred<{ state: string }>();
    let attempts = 0;
    mocks.request.mockImplementation((path: string) => {
      if (path === "/connections/keys") return Promise.resolve([key]);
      if (path === `/connections/receipts/${receiptId}`) {
        attempts += 1;
        return attempts === 1
          ? lookup.promise
          : Promise.resolve({ state: "not_found" });
      }
      throw new Error(path);
    });
    render(createElement(ConnectionsPage));
    const check = (await screen.findByRole("button", {
      name: "connections_check_receipt",
    })) as HTMLButtonElement;
    const cancel = screen.getByRole("button", {
      name: "connections_cancel_receipt",
    }) as HTMLButtonElement;
    fireEvent.click(check);
    expect(check.disabled).toBe(true);
    expect(cancel.disabled).toBe(true);
    fireEvent.click(check);
    expect(attempts).toBe(1);
    await act(async () => {
      lookup.reject(new Error("lookup offline"));
      await lookup.promise.catch(() => {});
    });
    expect(check.disabled).toBe(false);
    expect(screen.getByRole("alert").textContent).toBe(
      "connections_request_unknown",
    );
    expect(sessionStorage.getItem("agent-connection-pending-receipt")).toBe(
      receiptId,
    );
    fireEvent.click(check);
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe(
        "connections_not_found",
      ),
    );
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
    expect(attempts).toBe(2);
  });

  it("retains a receipt when cancellation is declined or fails and allows a confirmed retry", async () => {
    sessionStorage.setItem("agent-connection-pending-receipt", receiptId);
    const cancellation = deferred<{ state: string }>();
    let attempts = 0;
    mocks.request.mockImplementation((path: string, method?: string) => {
      if (path === "/connections/keys") return Promise.resolve([key]);
      if (
        path === `/connections/receipts/${receiptId}/cancel` &&
        method === "POST"
      ) {
        attempts += 1;
        return attempts === 1
          ? cancellation.promise
          : Promise.resolve({ state: "cancelled" });
      }
      throw new Error(path);
    });
    render(createElement(ConnectionsPage));
    const cancel = (await screen.findByRole("button", {
      name: "connections_cancel_receipt",
    })) as HTMLButtonElement;
    vi.mocked(window.confirm).mockReturnValueOnce(false);
    fireEvent.click(cancel);
    expect(attempts).toBe(0);
    expect(sessionStorage.getItem("agent-connection-pending-receipt")).toBe(
      receiptId,
    );
    fireEvent.click(cancel);
    expect(cancel.disabled).toBe(true);
    fireEvent.click(cancel);
    expect(attempts).toBe(1);
    await act(async () => {
      cancellation.reject(new Error("cancel offline"));
      await cancellation.promise.catch(() => {});
    });
    expect(cancel.disabled).toBe(false);
    expect(screen.getByRole("alert").textContent).toBe(
      "connections_request_unknown",
    );
    expect(sessionStorage.getItem("agent-connection-pending-receipt")).toBe(
      receiptId,
    );
    fireEvent.click(cancel);
    await waitFor(() =>
      expect(
        sessionStorage.getItem("agent-connection-pending-receipt"),
      ).toBeNull(),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "connections_cancel_receipt" }),
    ).toBeNull();
    fireEvent.change(screen.getByLabelText("connections_name"), {
      target: { value: "Writer" },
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
    expect(attempts).toBe(2);
  });

  it("shows copy feedback only for the credential actually copied", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    mocks.request.mockImplementation(async (path: string, method?: string) => {
      if (path === "/connections/keys" && method === "POST")
        return { key, token: "local-secret-once" };
      if (path === "/connections/keys") return [key];
      if (path === "/connections/pairings" && method === "POST")
        return { pairing, code: "pair-code" };
      throw new Error(path);
    });
    await createPairing();
    fireEvent.click(
      screen.getByRole("button", { name: "connections_create_key" }),
    );
    await screen.findByDisplayValue("local-secret-once");
    const pairingSection = screen
      .getByText("pair-code")
      .closest("section") as HTMLElement;
    const secretSection = screen
      .getByDisplayValue("local-secret-once")
      .closest("section") as HTMLElement;
    fireEvent.click(
      within(pairingSection).getByRole("button", { name: "connections_copy" }),
    );
    await within(pairingSection).findByRole("button", {
      name: "connections_copied",
    });
    expect(
      within(secretSection).getByRole("button", { name: "connections_copy" }),
    ).toBeTruthy();
    fireEvent.click(
      within(secretSection).getByRole("button", { name: "connections_copy" }),
    );
    await within(secretSection).findByRole("button", {
      name: "connections_copied",
    });
    expect(
      within(pairingSection).getByRole("button", { name: "connections_copy" }),
    ).toBeTruthy();
    expect(writeText.mock.calls).toEqual([
      ["pair-code"],
      ["local-secret-once"],
    ]);
    expect(
      sessionStorage.getItem("agent-connection-pending-receipt"),
    ).not.toContain("local-secret-once");
    fireEvent.click(
      screen.getByRole("button", { name: "connections_hide_secret" }),
    );
    expect(screen.queryByDisplayValue("local-secret-once")).toBeNull();
    expect(
      sessionStorage.getItem("agent-connection-pending-receipt"),
    ).toBeNull();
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
