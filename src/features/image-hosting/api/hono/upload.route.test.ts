import { Hono } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  activeSession: vi.fn(),
  resolveContext: vi.fn(),
  uploadForArticle: vi.fn(),
  uploadCommentImage: vi.fn(),
}));

vi.mock("@/lib/auth/auth.server", () => ({ getAuth: () => ({}) }));
vi.mock("@/lib/auth/session", () => ({
  getActiveSession: mocks.activeSession,
}));
vi.mock("@/lib/db", () => ({ getDb: () => ({}) }));
vi.mock("@/features/image-hosting/image-hosting.service", () => ({
  resolveImageHostingRequestContext: mocks.resolveContext,
  uploadForArticle: mocks.uploadForArticle,
  uploadCommentImage: mocks.uploadCommentImage,
}));
// Keep the real rateLimitMiddleware, but isolate its unused challenge imports.
vi.mock("@/features/challenge/service/challenge.service", () => ({
  getChallengeServerConfig: vi.fn(),
  isChallengeReady: vi.fn(),
  isFullSiteChallengeEnabled: vi.fn(),
  verifyAltchaSolutionPayload: vi.fn(),
}));

import { imageHostingUploadRoute } from "./upload.route";

const app = new Hono<{ Bindings: Env }>().route(
  "/api/image-hosting",
  imageHostingUploadRoute,
);
const checkLimit = vi.fn();
const idFromName = vi.fn((name: string) => name);
const executionCtx = {
  waitUntil: vi.fn(),
  passThroughOnException: vi.fn(),
} as unknown as ExecutionContext;
let env: Env;

function formData(): FormData {
  const form = new FormData();
  form.set(
    "image",
    new File(["synthetic bytes"], "test.png", { type: "image/png" }),
  );
  return form;
}

function request(path: string, body: BodyInit = formData()) {
  return app.request(
    `https://blog.example.com/api/image-hosting${path}`,
    { method: "POST", body },
    env,
    executionCtx,
  );
}

const pathways = [
  {
    path: "/upload",
    service: "uploadForArticle",
    reason: "IMAGE_HOSTING_UPLOAD_FAILED",
    data: { mode: "image-hosting", url: "/images/test.png" },
  },
  {
    path: "/upload/comment",
    service: "uploadCommentImage",
    reason: "COMMENT_IMAGE_UPLOAD_FAILED",
    data: { url: "/images/test.png" },
  },
] as const;

beforeEach(() => {
  vi.clearAllMocks();
  env = {
    ADMIN_EMAIL: "owner@example.com",
    BETTER_AUTH_SECRET: "synthetic-upload-secret-with-over-32-characters",
    BETTER_AUTH_URL: "https://blog.example.com",
    GITHUB_CLIENT_ID: "synthetic",
    GITHUB_CLIENT_SECRET: "synthetic",
    DOMAIN: "blog.example.com",
    ENVIRONMENT: "test",
    RATE_LIMITER: {
      idFromName,
      get: () => ({ checkLimit }),
    },
  } as unknown as Env;
  checkLimit.mockResolvedValue({ allowed: true, retryAfterMs: 0 });
  mocks.activeSession.mockResolvedValue({
    user: { id: "owner", email: "owner@example.com" },
  });
  mocks.resolveContext.mockImplementation(() => ({
    db: {},
    env,
    executionCtx,
  }));
  mocks.uploadForArticle.mockResolvedValue({
    error: null,
    data: pathways[0].data,
  });
  mocks.uploadCommentImage.mockResolvedValue({
    error: null,
    data: pathways[1].data,
  });
});

describe("image upload HTTP outcome boundaries", () => {
  it("rejects ingress 429 before parsing the body or starting an upload", async () => {
    checkLimit.mockResolvedValue({ allowed: false, retryAfterMs: 1500 });

    // This is not multipart data. It would fail body parsing if the handler ran.
    const response = await request("/upload/comment", "not multipart data");

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("2");
    expect(await response.json()).toEqual({
      code: "RATE_LIMITED",
      message: "Too Many Requests",
      retryAfterMs: 1500,
    });
    expect(idFromName).toHaveBeenCalledExactlyOnceWith(
      "comment-image:user:owner",
    );
    expect(checkLimit).toHaveBeenCalledExactlyOnceWith({
      capacity: 200,
      interval: "1h",
    });
    expect(mocks.resolveContext).not.toHaveBeenCalled();
    expect(mocks.uploadForArticle).not.toHaveBeenCalled();
    expect(mocks.uploadCommentImage).not.toHaveBeenCalled();
  });

  it.each(
    pathways,
  )("returns a handled rejection as non-retryable HTTP 422 at $path", async ({
    path,
    service,
    reason,
  }) => {
    mocks[service].mockResolvedValue({
      data: null,
      error: { reason, message: "Synthetic upload rejection" },
    });

    const response = await request(path);

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      ok: false,
      message: "Synthetic upload rejection",
    });
    expect(mocks[service]).toHaveBeenCalledTimes(1);
    expect(response.headers.get("Retry-After")).toBeNull();
  });

  it.each(
    pathways,
  )("retains the successful receipt and starts one upload at $path", async ({
    path,
    service,
    data,
  }) => {
    const response = await request(path);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, data });
    expect(mocks[service]).toHaveBeenCalledTimes(1);
    expect(mocks[service].mock.calls[0][1]).toBeInstanceOf(FormData);
    expect(mocks[service].mock.calls[0][2]).toEqual({
      origin: "https://blog.example.com",
    });
  });

  it.each(
    pathways,
  )("does not label an unhandled error as retryable ingress throttling at $path", async ({
    path,
    service,
  }) => {
    mocks[service].mockRejectedValue(new Error("Synthetic upload failure"));
    const response = await request(path);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      ok: false,
      message: "Synthetic upload failure",
    });
    expect(mocks[service]).toHaveBeenCalledTimes(1);
    expect(response.headers.get("Retry-After")).toBeNull();
  });

  it.each(
    pathways,
  )("retains the session guard before any upload or rate-limit operation at $path", async ({
    path,
  }) => {
    mocks.activeSession.mockResolvedValue(null);
    const response = await request(path);

    expect(response.status).toBe(401);
    expect(mocks.resolveContext).not.toHaveBeenCalled();
    expect(mocks.uploadForArticle).not.toHaveBeenCalled();
    expect(mocks.uploadCommentImage).not.toHaveBeenCalled();
    expect(checkLimit).not.toHaveBeenCalled();
  });

  it("requires the configured owner for article upload", async () => {
    mocks.activeSession.mockResolvedValue({
      user: { id: "editor", email: "editor@example.com", role: "admin" },
    });
    const response = await request("/upload");

    expect(response.status).toBe(403);
    expect(mocks.resolveContext).not.toHaveBeenCalled();
    expect(mocks.uploadForArticle).not.toHaveBeenCalled();
    expect(checkLimit).not.toHaveBeenCalled();
  });
});
