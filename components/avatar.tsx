"use client";

import { useEffect, useState } from "react";
import { useI18n } from "./i18n-provider";
import { avatarColor, avatarInitial, avatarInitials, AVATAR_SIZE } from "@/lib/avatar";
import { ApiError, api } from "@/lib/client/api";

type AvatarUser = { id: string; displayName: string; email: string; isGuest: boolean; avatarUrl: string | null };

const EVENT = "nexora:avatar";

/** Tell every <Avatar> on the page about a new (or removed) picture. */
export function announceAvatar(userId: string, url: string | null) {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { userId, url } }));
}

/**
 * The user's avatar: their custom picture, or the first letter of their registered name in a
 * coloured circle. Guests get a neutral circle with the first letter of "Guest".
 */
export function Avatar({ user, size = 32, className = "", initials = 1 }: { user: AvatarUser; size?: number; className?: string; initials?: 1 | 2 }) {
  const { t, locale } = useI18n();
  const [url, setUrl] = useState(user.avatarUrl);
  const [broken, setBroken] = useState(false);
  useEffect(() => setUrl(user.avatarUrl), [user.avatarUrl]);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ userId: string; url: string | null }>).detail;
      if (d.userId === user.id) {
        setUrl(d.url);
        setBroken(false);
      }
    };
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, [user.id]);

  const style = { width: size, height: size, fontSize: Math.round(size * (initials === 2 ? 0.38 : 0.44)) };
  if (url && !broken && !user.isGuest) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={url} alt="" width={size} height={size} style={style} onError={() => setBroken(true)}
        className={`shrink-0 rounded-full object-cover ${className}`} data-avatar="image" />
    );
  }
  const letter = user.isGuest
    ? avatarInitial(t("guest.name"), "", locale)
    : initials === 2
      ? avatarInitials(user.displayName, user.email, locale)
      : avatarInitial(user.displayName, user.email, locale);
  return (
    <span
      aria-hidden
      data-avatar={user.isGuest ? "guest" : "initial"}
      style={{ ...style, background: user.isGuest ? undefined : avatarColor(user.id) }}
      className={`flex shrink-0 select-none items-center justify-center rounded-full font-semibold leading-none ${user.isGuest ? "bg-soft text-muted ring-1 ring-inset ring-line" : "text-white"} ${className}`}
    >
      {letter}
    </span>
  );
}

/** Crop to a centred square, scale to 256 px and re-encode (drops EXIF, including location). */
export async function squareAvatar(file: File): Promise<Blob> {
  if (!/^image\//.test(file.type) && !/\.(png|jpe?g|webp|heic|heif|gif|bmp|avif)$/i.test(file.name)) throw new ApiError("avatar_invalid", 415);
  let bitmap: ImageBitmap | HTMLImageElement;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    bitmap = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      const src = URL.createObjectURL(file);
      img.onload = () => { URL.revokeObjectURL(src); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(src); reject(new ApiError("avatar_invalid", 415)); };
      img.src = src;
    });
  }
  const w = "naturalWidth" in bitmap ? bitmap.naturalWidth : bitmap.width;
  const h = "naturalHeight" in bitmap ? bitmap.naturalHeight : bitmap.height;
  if (!w || !h) throw new ApiError("avatar_invalid", 415);
  const side = Math.min(w, h);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = AVATAR_SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new ApiError("avatar_invalid", 415);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, (w - side) / 2, (h - side) / 2, side, side, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.88));
  // Older Safari can't encode WebP and silently returns PNG or null: fall back to JPEG.
  if (blob && blob.type === "image/webp") return blob;
  const jpeg = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.88));
  if (!jpeg) throw new ApiError("avatar_invalid", 415);
  return jpeg;
}

export async function uploadAvatar(file: File): Promise<string> {
  const blob = await squareAvatar(file);
  const fd = new FormData();
  fd.append("avatar", blob, blob.type === "image/webp" ? "avatar.webp" : "avatar.jpg");
  const r = await api<{ avatarUrl: string }>("/api/account/avatar", { method: "PUT", body: fd });
  return r.avatarUrl;
}

export async function removeAvatar(): Promise<void> {
  await api("/api/account/avatar", { method: "DELETE" });
}
