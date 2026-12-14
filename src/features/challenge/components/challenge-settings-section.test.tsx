// @vitest-environment jsdom
import { zodResolver } from "@hookform/resolvers/zod";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { FormProvider, type UseFormReturn, useForm } from "react-hook-form";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createSystemConfigFormSchema,
  DEFAULT_CONFIG,
  type SystemConfig,
} from "@/features/config/config.schema";
import { m } from "@/paraglide/messages";
import { ChallengeSettingsSection } from "./challenge-settings-section";

vi.mock("@/lib/theme-mode", () => ({ isFlare: true, isFuwari: false }));
vi.mock("@/features/config/queries", () => ({
  systemConfigQuery: {
    queryKey: ["challenge-local-config"],
    queryFn: () => ({}),
    enabled: false,
  },
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_target, key) => () => String(key) }),
}));
const clients: QueryClient[] = [];
function mount(provider: "altcha" | "turnstile" = "altcha") {
  const client = new QueryClient();
  clients.push(client);
  let form!: UseFormReturn<SystemConfig>;
  const save = vi.fn();
  function Harness() {
    form = useForm<SystemConfig>({
      resolver: zodResolver(createSystemConfigFormSchema(m)),
      defaultValues: { challenge: { ...DEFAULT_CONFIG.challenge, provider } },
    });
    return (
      <QueryClientProvider client={client}>
        <FormProvider {...form}>
          <form
            aria-label="challenge draft"
            noValidate
            onSubmit={form.handleSubmit((data) => save(data))}
          >
            <ChallengeSettingsSection />
            <button type="submit">Save draft</button>
          </form>
        </FormProvider>
      </QueryClientProvider>
    );
  }
  const view = render(<Harness />);
  return {
    ...view,
    save,
    get form() {
      return form;
    },
  };
}
function submit() {
  fireEvent.submit(screen.getByRole("form", { name: "challenge draft" }));
}
function numberField(label: string) {
  return screen.getByRole("spinbutton", { name: label }) as HTMLInputElement;
}
function choose(provider: "none" | "altcha" | "turnstile") {
  fireEvent.click(
    screen.getByRole("button", {
      name: `settings_challenge_provider_${provider}`,
    }),
  );
}
const labels = {
  difficulty: "settings_challenge_altcha_difficulty_label",
  max: "settings_challenge_fallback_max_label",
  timeout: "settings_challenge_fallback_timeout_label",
};
function expectDescribedError(input: HTMLInputElement, label: string) {
  expect(input.getAttribute("aria-invalid")).toBe("true");
  const description = document.getElementById(
    input.getAttribute("aria-describedby") ?? "",
  );
  expect(description?.textContent).toContain(label);
  expect(description?.textContent?.length).toBeGreaterThan(label.length + 2);
}
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
});

describe("Flare challenge numeric draft validation", () => {
  it("saves cleared optional numbers as undefined while keeping provider and scope drafts", async () => {
    const view = mount();
    fireEvent.change(numberField(labels.difficulty), { target: { value: "" } });
    choose("turnstile");
    fireEvent.change(numberField(labels.max), { target: { value: "" } });
    fireEvent.change(numberField(labels.timeout), { target: { value: "" } });
    fireEvent.click(
      screen.getByRole("button", {
        name: /^settings_challenge_scope_full_site/,
      }),
    );
    submit();
    await waitFor(() => expect(view.save).toHaveBeenCalledTimes(1));
    const challenge = view.save.mock.calls[0][0].challenge;
    expect(challenge.provider).toBe("turnstile");
    expect(challenge.scope).toBe("full-site");
    expect(challenge.altcha.difficulty).toBeUndefined();
    expect(challenge.turnstile.fallback.maxFailures).toBeUndefined();
    expect(challenge.turnstile.fallback.timeoutMs).toBeUndefined();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows an associated ALTCHA range error, preserves the draft, and clears the error after correction", async () => {
    const view = mount();
    const difficulty = numberField(labels.difficulty);
    fireEvent.change(difficulty, { target: { value: "1" } });
    submit();
    await screen.findByRole("alert");
    expectDescribedError(difficulty, labels.difficulty);
    expect(view.save).not.toHaveBeenCalled();
    expect(view.form.getValues("challenge.altcha.difficulty")).toBe(1);
    expect(view.form.getFieldState("challenge.altcha.difficulty").isDirty).toBe(
      true,
    );
    fireEvent.change(difficulty, { target: { value: "60000" } });
    submit();
    await waitFor(() => expect(view.save).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(difficulty.getAttribute("aria-invalid")).toBe("false");
  });

  it("identifies both invalid Turnstile fallback fields through visible descriptions", async () => {
    const view = mount("turnstile");
    const max = numberField(labels.max);
    const timeout = numberField(labels.timeout);
    fireEvent.change(max, { target: { value: "21" } });
    fireEvent.change(timeout, { target: { value: "1000" } });
    submit();
    await screen.findByRole("alert");
    expectDescribedError(max, labels.max);
    expectDescribedError(timeout, labels.timeout);
    expect(max.getAttribute("aria-describedby")).not.toBe(
      timeout.getAttribute("aria-describedby"),
    );
    expect(view.save).not.toHaveBeenCalled();
    expect(view.form.getValues("challenge.turnstile.fallback")).toEqual({
      maxFailures: 21,
      timeoutMs: 1000,
    });
  });

  it("keeps a named invalid field visible in the summary after switching the provider off", async () => {
    const view = mount();
    fireEvent.change(numberField(labels.difficulty), {
      target: { value: "1" },
    });
    submit();
    await screen.findByRole("alert");
    await act(async () => choose("none"));
    expect(screen.queryByRole("spinbutton")).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain(labels.difficulty);
    expect(view.form.getValues("challenge.altcha.difficulty")).toBe(1);
    choose("altcha");
    expect(numberField(labels.difficulty).value).toBe("1");
    expectDescribedError(numberField(labels.difficulty), labels.difficulty);
    expect(view.save).not.toHaveBeenCalled();
  });
});
