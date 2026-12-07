// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { type ComponentProps, createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const theme = vi.hoisted(() => ({ fuwari: false }));
vi.mock("@/lib/theme-mode", () => ({
  isFlare: false,
  get isFuwari() {
    return theme.fuwari;
  },
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));
vi.mock("@/paraglide/runtime", () => ({ getLocale: () => "en" }));
vi.mock("@/features/skills/components/skill-selector", () => ({
  SkillSelector: () => null,
}));
vi.mock("@/features/tags/components/tag-selector", () => ({
  TagSelector: () => null,
}));

import { PostEditorMetadata } from "@/features/posts/components/post-editor/post-editor-metadata";
import { defaultPostData } from "@/features/posts/components/post-editor/types";
import { toLocalDateString } from "@/lib/utils";

afterEach(cleanup);

function mountMetadata(iso: string | null) {
  const onPostChange = vi.fn();
  const props: ComponentProps<typeof PostEditorMetadata> = {
    post: { ...defaultPostData, publishedAt: iso ? new Date(iso) : null },
    editorSessionKey: 1,
    isGeneratingSlug: false,
    isCalculatingReadTime: false,
    isGeneratingSummary: false,
    isGeneratingTags: false,
    isGeneratingPassword: false,
    canEditAuthor: false,
    authorCandidates: [],
    onPostChange,
    onGenerateSlug: vi.fn(),
    onCalculateReadTime: vi.fn(),
    onGenerateSummary: vi.fn(),
    onGenerateTags: vi.fn(),
    onGeneratePassword: vi.fn(),
  };
  const view = render(createElement(PostEditorMetadata, props));
  return { ...view, props, onPostChange };
}

describe(`DatePicker real PostEditorMetadata caller in ${process.env.TZ ?? "host timezone"}`, () => {
  it("runs with the requested real process timezone", () => {
    if (process.env.TZ) {
      expect(new Intl.DateTimeFormat("en-US").resolvedOptions().timeZone).toBe(
        process.env.TZ,
      );
      const offset = {
        "America/Los_Angeles": 480,
        UTC: 0,
        "Asia/Shanghai": -480,
      }[process.env.TZ];
      if (offset !== undefined)
        expect(new Date("2026-01-01T12:00:00Z").getTimezoneOffset()).toBe(
          offset,
        );
    }
  });

  for (const name of ["default", "fuwari"] as const) {
    // Real Metadata renders and accessible-name queries can exceed 5s on shared CI.
    describe(name, { timeout: 15_000 }, () => {
      it.each([
        ["2026-01-01", "January 2026", "January 1, 2026"],
        ["2026-03-01", "March 2026", "March 1, 2026"],
        ["2024-02-29", "February 2024", "February 29, 2024"],
        ["2026-03-08", "March 2026", "March 8, 2026"],
        ["2026-11-01", "November 2026", "November 1, 2026"],
        ["2026-12-31", "December 2026", "December 31, 2026"],
      ])("opens the local month and exact selected day for publishedAt %s", (date, month, dayLabel) => {
        theme.fuwari = name === "fuwari";
        const view = mountMetadata(`${date}T12:00:00Z`);
        const trigger = screen.getByRole("button", {
          name: "common_select_date",
        });
        expect(trigger.textContent).toBe(
          toLocalDateString(view.props.post.publishedAt!),
        );
        expect(trigger.getAttribute("aria-expanded")).toBe("false");
        fireEvent.click(trigger);
        const calendar = screen.getByRole("group", { name: month });
        expect(trigger.getAttribute("aria-controls")).toBe(calendar.id);
        expect(
          within(calendar)
            .getByRole("button", { name: dayLabel })
            .getAttribute("aria-pressed"),
        ).toBe("true");
        expect(
          Array.from(calendar.querySelectorAll("abbr"), (day) => day.title),
        ).toEqual([
          "Sunday",
          "Monday",
          "Tuesday",
          "Wednesday",
          "Thursday",
          "Friday",
          "Saturday",
        ]);
        expect(
          Array.from(
            calendar.querySelectorAll("abbr"),
            (day) => day.textContent,
          ),
        ).toEqual(["S", "M", "T", "W", "T", "F", "S"]);
        expect(view.onPostChange).not.toHaveBeenCalled();
      });

      it("selects through the actual publishedAt UTC-noon callback and returns focus", () => {
        theme.fuwari = name === "fuwari";
        const view = mountMetadata("2026-03-01T12:00:00Z");
        const trigger = screen.getByRole("button", {
          name: "common_select_date",
        });
        fireEvent.click(trigger);
        fireEvent.click(screen.getByRole("button", { name: "March 8, 2026" }));
        expect(view.onPostChange).toHaveBeenCalledExactlyOnceWith({
          publishedAt: new Date("2026-03-08T12:00:00Z"),
        });
        const selected = view.onPostChange.mock.calls[0][0].publishedAt as Date;
        expect(toLocalDateString(selected)).toBe("2026-03-08");
        expect(screen.queryByRole("group", { name: "March 2026" })).toBeNull();
        expect(document.activeElement).toBe(trigger);
        view.rerender(
          createElement(PostEditorMetadata, {
            ...view.props,
            post: { ...view.props.post, publishedAt: selected },
          }),
        );
        expect(trigger.textContent).toBe("2026-03-08");
        fireEvent.click(trigger);
        expect(
          screen
            .getByRole("button", { name: "March 8, 2026" })
            .getAttribute("aria-pressed"),
        ).toBe("true");
      });

      it("follows external caller updates while open and resets browsed months on reopen", () => {
        theme.fuwari = name === "fuwari";
        const view = mountMetadata("2026-03-01T12:00:00Z");
        const trigger = screen.getByRole("button", {
          name: "common_select_date",
        });
        fireEvent.click(trigger);
        fireEvent.click(
          screen.getByRole("button", { name: "pagination_next" }),
        );
        expect(screen.getByRole("group", { name: "April 2026" })).toBeTruthy();
        fireEvent.keyDown(
          screen.getByRole("button", { name: "April 1, 2026" }),
          { key: "Escape" },
        );
        expect(document.activeElement).toBe(trigger);
        fireEvent.click(trigger);
        expect(screen.getByRole("group", { name: "March 2026" })).toBeTruthy();
        view.rerender(
          createElement(PostEditorMetadata, {
            ...view.props,
            post: {
              ...view.props.post,
              publishedAt: new Date("2026-05-01T12:00:00Z"),
            },
          }),
        );
        expect(screen.getByRole("group", { name: "May 2026" })).toBeTruthy();
        expect(
          screen
            .getByRole("button", { name: "May 1, 2026" })
            .getAttribute("aria-pressed"),
        ).toBe("true");
        fireEvent.click(
          screen.getByRole("button", { name: "pagination_prev" }),
        );
        expect(screen.getByRole("group", { name: "April 2026" })).toBeTruthy();
        fireEvent.mouseDown(document.body);
        expect(screen.queryByRole("group", { name: "April 2026" })).toBeNull();
        fireEvent.click(trigger);
        expect(screen.getByRole("group", { name: "May 2026" })).toBeTruthy();
      });
    });
  }
});
