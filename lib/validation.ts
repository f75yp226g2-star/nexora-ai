import { z } from "zod";
import { LOCALES } from "./i18n/config";

/** Shared between client forms and server routes. */
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .email();

export function isStrongPassword(pw: string): boolean {
  return pw.length >= 10 && pw.length <= 200 && /[A-Za-z\p{L}]/u.test(pw) && /\d/.test(pw);
}

export const passwordSchema = z.string().min(1).max(200);

export const displayNameSchema = z
  .string()
  .trim()
  .max(80)
  .transform((s) => s.replace(/[\u0000-\u001F\u007F]/g, ""));

export const localeSchema = z.enum(LOCALES);
