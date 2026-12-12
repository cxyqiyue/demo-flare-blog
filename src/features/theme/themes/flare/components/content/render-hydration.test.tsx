// @vitest-environment jsdom
import { act } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { renderReact } from "./render";

it("hydrates a published table without parser-inserted rows changing the React tree", async () => {
  const tree = renderReact({
    type: "doc",
    content: [
      {
        type: "table",
        content: [
          {
            type: "tableRow",
            content: [
              {
                type: "tableHeader",
                content: [
                  {
                    type: "paragraph",
                    content: [{ type: "text", text: "列标题" }],
                  },
                ],
              },
              {
                type: "tableCell",
                content: [
                  {
                    type: "paragraph",
                    content: [{ type: "text", text: "表格内容" }],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  });
  const container = document.createElement("div");
  container.innerHTML = renderToString(tree);
  document.body.appendChild(container);
  const serverTable = container.querySelector("table");
  const recoverable = vi.fn();
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let root: ReturnType<typeof hydrateRoot> | undefined;
  try {
    await act(async () => {
      root = hydrateRoot(container, tree, { onRecoverableError: recoverable });
    });
    expect(container.querySelector("table")).toBe(serverTable);
    expect(container.querySelectorAll("table > tbody > tr")).toHaveLength(1);
    expect(container.querySelector("th")?.textContent).toBe("列标题");
    expect(container.querySelector("td")?.textContent).toBe("表格内容");
    expect(recoverable).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
  } finally {
    if (root) await act(async () => root?.unmount());
    container.remove();
    errors.mockRestore();
    vi.unstubAllGlobals();
  }
});
