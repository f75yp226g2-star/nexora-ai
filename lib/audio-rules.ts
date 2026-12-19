/* Audio formats accepted for voice transcription. Shared by the browser recorder and the server. */

/** Longest recording the browser keeps (ms) and the largest upload the server accepts. */
export const AUDIO_MAX_MS = 60_000;
export const AUDIO_MAX_BYTES = 10 * 1024 * 1024;

/** Recorder formats in order of preference: Opus/WebM (Chrome, Firefox, Android), MP4/AAC (Safari / iOS). */
export const RECORDER_MIME_TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/aac", "audio/ogg;codecs=opus"];

export function pickRecorderMime(isTypeSupported: (t: string) => boolean): string {
  return RECORDER_MIME_TYPES.find((t) => {
    try {
      return isTypeSupported(t);
    } catch {
      return false;
    }
  }) ?? "";
}

export type AudioType = { mime: string; ext: string };

/** Identify audio by its leading bytes. Returns null for anything that is not a supported audio container. */
export function detectAudio(buf: Uint8Array): AudioType | null {
  const at = (sig: number[], offset = 0) => buf.length >= offset + sig.length && sig.every((b, i) => buf[offset + i] === b);
  const ascii = (offset: number, len: number) => String.fromCharCode(...buf.subarray(offset, offset + len));
  if (at([0x1a, 0x45, 0xdf, 0xa3])) return { mime: "audio/webm", ext: "webm" };
  if (at([0x4f, 0x67, 0x67, 0x53])) return { mime: "audio/ogg", ext: "ogg" };
  if (at([0x52, 0x49, 0x46, 0x46]) && ascii(8, 4) === "WAVE") return { mime: "audio/wav", ext: "wav" };
  if (at([0x66, 0x74, 0x79, 0x70], 4)) {
    // ISO-BMFF: Safari records audio as M4A/MP4; refuse image brands (HEIC/AVIF).
    const brand = ascii(8, 4);
    if (/^(heic|heix|hevc|heim|heis|mif1|msf1|avif)$/.test(brand)) return null;
    return { mime: "audio/mp4", ext: "m4a" };
  }
  if (at([0x49, 0x44, 0x33])) return { mime: "audio/mpeg", ext: "mp3" };
  if (buf[0] === 0xff && (buf[1] & 0xf6) === 0xf0) return { mime: "audio/aac", ext: "aac" }; // ADTS (layer bits 00)
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return { mime: "audio/mpeg", ext: "mp3" }; // MPEG frame sync
  return null;
}

export function extensionForMime(mime: string): string {
  if (mime.includes("webm")) return "webm";
  if (mime.includes("ogg")) return "ogg";
  if (mime.includes("mp4") || mime.includes("m4a")) return "m4a";
  if (mime.includes("aac")) return "aac";
  if (mime.includes("wav")) return "wav";
  if (mime.includes("mpeg")) return "mp3";
  return "webm";
}
