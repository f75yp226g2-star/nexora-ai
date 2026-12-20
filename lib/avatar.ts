/* Avatars: the first letter of the user's name in a coloured circle, or a custom picture. */

export const AVATAR_MAX_BYTES = 512 * 1024;
export const AVATAR_SIZE = 256;

/** Background colours with white text at ≥ 4.5:1 contrast. */
export const AVATAR_COLORS = ["#6d28d9", "#1d4ed8", "#0e7490", "#047857", "#b45309", "#b91c1c", "#be185d", "#4338ca", "#0f766e", "#7e22ce"];

/** Stable colour for a user (same colour on every device and session). */
export function avatarColor(seed: string): string {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return AVATAR_COLORS[(h >>> 0) % AVATAR_COLORS.length];
}

/**
 * First visible letter of the registered name (or of the e-mail's local part). Works for
 * Arabic, CJK and emoji: it takes a whole grapheme, not half a surrogate pair.
 */
export function avatarInitial(name: string, email = "", locale = "en"): string {
  const source = (name.trim() || email.split("@")[0] || "").replace(/^[^\p{L}\p{N}\p{Extended_Pictographic}]+/u, "");
  if (!source) return "?";
  let first = source;
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    first = [...new Intl.Segmenter(locale, { granularity: "grapheme" }).segment(source)][0]?.segment ?? source;
  } else {
    first = Array.from(source)[0];
  }
  return first.toLocaleUpperCase(locale);
}

/**
 * Two initials for the compact account button ("Yasmin Ali" → "YA"), from the first two words
 * of the name; one word gives one letter. Arabic-script letters are kept apart with a
 * zero-width non-joiner so they show as two initials, not one joined word.
 */
export function avatarInitials(name: string, email = "", locale = "en"): string {
  const words = name.trim().split(/\s+/).filter((w) => /[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(w));
  if (words.length < 2) return avatarInitial(name, email, locale);
  const a = avatarInitial(words[0], "", locale);
  const b = avatarInitial(words[1], "", locale);
  const joining = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/u.test(a + b);
  return joining ? `${a}\u200C${b}` : a + b;
}

/** PNG, JPEG or WebP by magic bytes; null for anything else (SVG, GIF, HTML, …). */
export function detectAvatar(buf: Uint8Array): "image/png" | "image/jpeg" | "image/webp" | null {
  const at = (sig: number[], off = 0) => buf.length >= off + sig.length && sig.every((b, i) => buf[off + i] === b);
  if (at([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (at([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (at([0x52, 0x49, 0x46, 0x46]) && at([0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  return null;
}
