import { and, eq } from "drizzle-orm";
import { fetchAllUsage } from "@/features/cloudflare-usage/lib/cf-graphql";
import * as ConfigService from "@/features/config/service/config.service";
import { sendEmail } from "@/features/email/service/email.service";
import { NOTIFICATION_EVENT } from "@/features/notification/notification.schema";
import { sendWebhookRequest } from "@/features/webhook/api/webhook.consumer";
import { type DB, getDb } from "@/lib/db";
import { CfAlertStateTable } from "@/lib/db/schema";
import { serverEnv } from "@/lib/env/server.env";
import { mapUsageToServices } from "./cloudflare-usage.service";
import {
  type CfAlertState,
  computeAlertRows,
  renderUsageAlertContent,
  resolveAlertsToSend,
  shouldDispatchUsageAlerts,
} from "./cloudflare-usage-alerts.utils";

export type {
  CfAlertLevel,
  CfAlertRow,
  CfAlertState,
  CfAlertStateEntry,
} from "./cloudflare-usage-alerts.utils";
export {
  computeAlertRows,
  renderUsageAlertContent,
  resolveAlertsToSend,
  shouldDispatchUsageAlerts,
} from "./cloudflare-usage-alerts.utils";

interface DeliveryState {
  version: 2;
  sent: CfAlertState;
  lease?: { token: string; expiresAt: number };
}
const LEASE_MS = 10 * 60_000;

function parseState(raw: string): DeliveryState {
  const state = JSON.parse(raw) as DeliveryState;
  if (state.version !== 2 || !state.sent || typeof state.sent !== "object") {
    throw new Error("Invalid usage alert delivery state");
  }
  return state;
}

/** Compare-and-swap a channel lease in D1, shared across isolates/colos. The
 * legacy day-wide state is deliberately not imported: it recorded attempts,
 * so it cannot prove that any channel actually accepted a notification. */
async function claimChannel(db: DB, key: string) {
  const token = crypto.randomUUID();
  for (let attempt = 0; attempt < 4; attempt++) {
    const row = await db.query.CfAlertStateTable.findFirst({
      where: eq(CfAlertStateTable.day, key),
    });
    const previous: DeliveryState = row
      ? parseState(row.stateJson)
      : { version: 2, sent: {} };
    if (previous.lease && previous.lease.expiresAt > Date.now()) return null;
    const claimed = JSON.stringify({
      ...previous,
      lease: { token, expiresAt: Date.now() + LEASE_MS },
    });
    const changed = row
      ? await db
          .update(CfAlertStateTable)
          .set({ stateJson: claimed })
          .where(
            and(
              eq(CfAlertStateTable.day, key),
              eq(CfAlertStateTable.stateJson, row.stateJson),
            ),
          )
          .returning()
      : await db
          .insert(CfAlertStateTable)
          .values({ day: key, stateJson: claimed })
          .onConflictDoNothing()
          .returning();
    if (changed.length) return { previous, claimed };
  }
  throw new Error("Usage alert delivery state contention");
}

async function channelKey(day: string, identity: unknown): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(identity)),
  );
  const hash = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return `${day}:${hash}`;
}

/** An hourly retry sends only failed channels. A successful channel records
 * its highest delivered level after acceptance, never before delivery. */
export async function checkAndDispatchUsageAlerts(
  env: Env,
  executionCtx: ExecutionContext,
): Promise<void> {
  try {
    const db = getDb(env);
    const context = { env, db, executionCtx };
    const config = await ConfigService.getSystemConfig(context);
    const ca = config.cloudflareAnalytics;
    const accountId = env.CLOUDFLARE_ACCOUNT_ID ?? "";
    if (!shouldDispatchUsageAlerts(ca, accountId)) return;
    const services = mapUsageToServices(
      await fetchAllUsage(env, accountId, ca.apiToken, "quota"),
    );
    const alerts = computeAlertRows(services, ca.alert.thresholds);
    if (!alerts.length) return;
    const day = new Date().toISOString().split("T")[0];
    const { LOCALE, ADMIN_EMAIL } = serverEnv(env);
    const locale = LOCALE === "zh" ? "zh" : "en";
    const channels: Array<{
      identity: unknown;
      send: (
        content: ReturnType<typeof renderUsageAlertContent>,
        key: string,
      ) => Promise<void>;
    }> = [];
    if (ca.alert.emailEnabled !== false && ADMIN_EMAIL) {
      channels.push({
        identity: ["email", ADMIN_EMAIL],
        send: async (content, key) => {
          const result = await sendEmail(context, {
            to: ADMIN_EMAIL,
            subject: content.subject,
            html: content.html,
            idempotencyKey: key,
          });
          if (result.error)
            throw new Error(
              `Usage alert email rejected: ${result.error.reason}`,
            );
        },
      });
    }
    if (ca.alert.webhookEnabled !== false) {
      for (const endpoint of config.notification?.webhooks ?? []) {
        if (!endpoint.enabled) continue;
        channels.push({
          identity: ["webhook", endpoint],
          send: async (content, key) => {
            await sendWebhookRequest(
              { env },
              {
                endpointId: endpoint.id,
                type: endpoint.type ?? "generic",
                url: endpoint.type === "telegram" ? "" : endpoint.url.trim(),
                secret: endpoint.secret,
                botToken: endpoint.botToken,
                chatId: endpoint.chatId,
                template: endpoint.template,
                event: {
                  type: NOTIFICATION_EVENT.CLOUDFLARE_USAGE_ALERT,
                  data: {
                    subject: content.subject,
                    message: content.message,
                    html: content.html,
                  },
                },
              },
              key,
            );
          },
        });
      }
    }
    for (const channel of channels) {
      try {
        const key = await channelKey(day, channel.identity);
        const claim = await claimChannel(db, key);
        if (!claim) continue;
        let sent = claim.previous.sent;
        try {
          const { toSend, nextState } = resolveAlertsToSend(alerts, sent, day);
          if (toSend.length) {
            const deliveryKey = `${key}:${toSend
              .map(
                (row) =>
                  `${row.service}:${row.percentage >= 100 ? "exhausted" : "threshold"}`,
              )
              .sort()
              .join(",")}`;
            await channel.send(
              renderUsageAlertContent(locale, toSend),
              deliveryKey,
            );
            sent = nextState;
          }
        } finally {
          // The CAS also prevents an expired claimant from acknowledging or
          // unlocking a lease acquired by a newer invocation.
          const finished = await db
            .update(CfAlertStateTable)
            .set({
              stateJson: JSON.stringify({
                version: 2,
                sent,
              } satisfies DeliveryState),
            })
            .where(
              and(
                eq(CfAlertStateTable.day, key),
                eq(CfAlertStateTable.stateJson, claim.claimed),
              ),
            )
            .returning();
          if (!finished.length) {
            report(
              "cloudflare usage alert channel failed",
              new Error("Usage alert delivery lease lost"),
            );
          }
        }
      } catch (error) {
        report("cloudflare usage alert channel failed", error);
      }
    }
  } catch (error) {
    report("cloudflare usage alert check failed", error);
  }
}

function report(message: string, error: unknown) {
  console.error(
    JSON.stringify({
      message,
      error: error instanceof Error ? error.message : String(error),
    }),
  );
}
