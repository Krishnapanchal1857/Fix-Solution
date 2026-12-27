import type { AppConfig } from "./config";

export type EmailKind =
  | "email_verification"
  | "password_reset"
  | "magic_link"
  | "account_notice";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  url?: string;
  kind: EmailKind;
}

export interface DevOutboxEntry extends EmailMessage {
  id: string;
  sentAt: string;
}

const globalRef = globalThis as unknown as { __fixsolutionOutbox?: DevOutboxEntry[] };

function outbox(): DevOutboxEntry[] {
  if (!globalRef.__fixsolutionOutbox) globalRef.__fixsolutionOutbox = [];
  return globalRef.__fixsolutionOutbox;
}

export function clearDevOutbox(): void {
  outbox().length = 0;
}

/**
 * Non-production development outbox. Links are never written to server logs;
 * they are only readable through the development-only outbox endpoint.
 */
export function readDevOutbox(email?: string, limit = 20): DevOutboxEntry[] {
  const wanted = email?.trim().toLowerCase();
  return outbox()
    .filter((entry) => !wanted || entry.to.toLowerCase() === wanted)
    .slice(-limit)
    .reverse();
}

export function maskEmail(address: string): string {
  const [local, domain] = address.split("@");
  if (!local || !domain) return "•••";
  const shown = local.slice(0, 1);
  return `${shown}•••@${domain}`;
}

function htmlFor(message: EmailMessage): string {
  const link = message.url
    ? `<p><a href="${escapeHtml(message.url)}" style="display:inline-block;padding:10px 16px;border-radius:10px;background:#e08a4f;color:#160d06;font-weight:600;text-decoration:none">Continue</a></p><p style="word-break:break-all;color:#8a8f98;font-size:12px">${escapeHtml(message.url)}</p>`
    : "";
  return `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;line-height:1.55;color:#1b1e20"><p>${escapeHtml(message.text).replace(/\n/g, "<br/>")}</p>${link}<p style="color:#8a8f98;font-size:12px">FixSolution never asks for your password by email.</p></div>`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export interface EmailDelivery {
  delivered: "dev_outbox" | "smtp";
}

/**
 * Sends a transactional email. `console` is a development-only outbox and is
 * refused in production; `smtp` requires SMTP_HOST and explicit credentials.
 */
export async function sendEmail(config: AppConfig, message: EmailMessage): Promise<EmailDelivery> {
  if (config.emailProvider === "console") {
    if (config.isProduction) {
      throw new Error("EMAIL_PROVIDER=console is not available in production.");
    }
    const entry: DevOutboxEntry = {
      ...message,
      id: `mail_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      sentAt: new Date().toISOString(),
    };
    const list = outbox();
    list.push(entry);
    if (list.length > 200) list.splice(0, list.length - 200);
    // Server logs only carry metadata: recipient is masked and links stay in the dev outbox.
    console.info(`[email:dev-outbox] ${message.kind} → ${maskEmail(message.to)}`);
    return { delivered: "dev_outbox" };
  }

  if (!config.smtp.host) {
    throw new Error("SMTP_HOST is not configured; transactional email cannot be sent.");
  }
  const nodemailer = await import("nodemailer");
  const transport = nodemailer.createTransport({
    host: config.smtp.host,
    port: config.smtp.port,
    secure: config.smtp.secure,
    auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.password ?? "" } : undefined,
  });
  await transport.sendMail({
    from: config.emailFrom,
    to: message.to,
    subject: message.subject,
    text: message.text,
    html: htmlFor(message),
  });
  return { delivered: "smtp" };
}
