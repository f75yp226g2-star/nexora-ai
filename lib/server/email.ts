import "server-only";
import nodemailer, { type Transporter } from "nodemailer";
import { env, isProd } from "./env";
import { log } from "./log";
import { getDictionary, type Locale } from "@/lib/i18n";

let transport: Transporter | null = null;

function getTransport() {
  const url = env().SMTP_URL;
  if (!url) return null;
  transport ??= nodemailer.createTransport(url);
  return transport;
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/**
 * Sends a transactional email in the user's language.
 * Without SMTP configured, development logs the link to the server console;
 * production reports `delivered: false` so the UI can say email is unavailable.
 */
export async function sendActionEmail(opts: { to: string; locale: string; kind: "verify" | "reset"; link: string }) {
  const d = getDictionary(opts.locale as Locale);
  const subject = opts.kind === "verify" ? d["email.verifySubject"] : d["email.resetSubject"];
  const body = opts.kind === "verify" ? d["email.verifyBody"] : d["email.resetBody"];
  const button = opts.kind === "verify" ? d["email.verifyButton"] : d["email.resetButton"];
  const dir = ["ar", "he", "fa", "ur"].includes(opts.locale) ? "rtl" : "ltr";
  const html = `<!doctype html><html dir="${dir}"><body style="font-family:system-ui,sans-serif;background:#0b0d12;color:#e7e9ee;padding:24px">
<div style="max-width:520px;margin:auto;background:#151923;border-radius:16px;padding:28px">
<h1 style="margin:0 0 4px;font-size:20px">NEXORA AI</h1>
<p>${escapeHtml(body)}</p>
<p><a href="${escapeHtml(opts.link)}" style="display:inline-block;background:#7c5cff;color:#fff;padding:12px 18px;border-radius:10px;text-decoration:none">${escapeHtml(button)}</a></p>
<p style="color:#8a90a2;font-size:12px">${escapeHtml(d["email.ignore"])}</p></div></body></html>`;
  const text = `${body}\n\n${opts.link}\n\n${d["email.ignore"]}`;

  const t = getTransport();
  if (!t) {
    if (!isProd()) {
      log("warn", "SMTP_URL not configured — email not sent. Development link follows.", { to: opts.to, kind: opts.kind, link: opts.link });
    } else {
      log("error", "SMTP_URL not configured — cannot send email", { kind: opts.kind });
    }
    return { delivered: false };
  }
  await t.sendMail({ from: env().EMAIL_FROM, to: opts.to, subject, text, html });
  return { delivered: true };
}
