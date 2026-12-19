/** Upload rules shared by the browser (pre-checks) and the server (authoritative checks). */

export const TEXT_EXTENSIONS = [
  "txt", "md", "markdown", "csv", "tsv", "json", "xml", "yaml", "yml", "log", "ini", "toml", "sql", "html", "htm", "css", "scss",
  "js", "mjs", "cjs", "ts", "tsx", "jsx", "py", "java", "c", "h", "cpp", "hpp", "cs", "go", "rs", "rb", "php", "swift", "kt",
  "sh", "bash", "r", "m", "lua", "pl", "dart", "scala", "vue", "svelte", "tex", "srt", "vtt",
] as const;
export const DOCUMENT_EXTENSIONS = ["pdf", "docx"] as const;
export const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "gif", "webp"] as const;
/** Phone camera formats the browser converts to JPEG before upload (when it can decode them). */
export const CONVERTIBLE_IMAGE_EXTENSIONS = ["heic", "heif", "avif", "bmp"] as const;

/** Largest image sent to a model inline. */
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
/** Longest side, in pixels, images are scaled down to before upload. */
export const IMAGE_MAX_SIDE = 2560;

export function extensionOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i >= 0 ? name.slice(i + 1).toLowerCase() : "";
}

const ALL = new Set<string>([...TEXT_EXTENSIONS, ...DOCUMENT_EXTENSIONS, ...IMAGE_EXTENSIONS, ...CONVERTIBLE_IMAGE_EXTENSIONS]);

export function isAllowedExtension(ext: string): boolean {
  return ALL.has(ext);
}

/** Value for <input type="file" accept>: extensions plus image MIME types (needed for iOS photo picker). */
export const ACCEPT_ATTR = [
  ...[...ALL].map((e) => `.${e}`),
  "image/png", "image/jpeg", "image/gif", "image/webp", "image/heic", "image/heif",
  "application/pdf", "text/plain", "text/csv",
].join(",");
