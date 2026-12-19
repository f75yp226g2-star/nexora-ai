/* Text helpers for voice: turn streamed Markdown into speakable sentences as early as possible. */

/** Strip Markdown and other things that should not be read aloud. */
export function speakableText(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\$\$[\s\S]*?\$\$/g, " ")
    .replace(/\*\*|__|~~|\*(?=\S)|(?<=\S)\*/g, "")
    .replace(/[#>*|]+/g, " ")
    .replace(/\[(\d+)\]/g, "")
    .replace(/[\p{Extended_Pictographic}\u200D\uFE0F]/gu, "")
    .replace(/\s+/g, " ")
    .replace(/\s+([.,!?؟،…:;])/g, "$1")
    .trim();
}

const END = /[.!?…。！？؟]+["'”’)\]]*(?=\s|$)|\n+/g;

/**
 * Splits a streamed reply into sentences. The first chunk is released at the first sentence end
 * (low latency to first audio); later chunks are at least `minChars` long so speech sounds natural.
 */
export class SentenceSplitter {
  private buf = "";
  private emitted = 0;
  constructor(private minChars = 40, private maxChars = 260) {}

  push(delta: string): string[] {
    this.buf += delta;
    const out: string[] = [];
    for (;;) {
      const min = this.emitted === 0 ? 1 : this.minChars;
      let cut = -1;
      END.lastIndex = 0;
      for (let m = END.exec(this.buf); m; m = END.exec(this.buf)) {
        const end = m.index + m[0].length;
        if (end >= min) {
          cut = end;
          break;
        }
      }
      // Very long sentence without punctuation: break at a space so speech can start.
      if (cut < 0 && this.buf.length > this.maxChars) {
        const space = this.buf.lastIndexOf(" ", this.maxChars);
        cut = space > this.minChars ? space : this.maxChars;
      }
      if (cut < 0) break;
      const piece = speakableText(this.buf.slice(0, cut));
      this.buf = this.buf.slice(cut);
      if (piece) {
        out.push(piece);
        this.emitted++;
      }
    }
    return out;
  }

  flush(): string[] {
    const rest = speakableText(this.buf);
    this.buf = "";
    return rest ? [rest] : [];
  }
}

/** Little-endian 16-bit PCM → WAV container (for Gemini TTS output, which is raw PCM). */
export function pcmToWav(pcm: Uint8Array, sampleRate = 24000, channels = 1): Uint8Array {
  const out = new Uint8Array(44 + pcm.length);
  const v = new DataView(out.buffer);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, 36 + pcm.length, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, channels, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * channels * 2, true);
  v.setUint16(32, channels * 2, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, pcm.length, true);
  out.set(pcm, 44);
  return out;
}

/** Gemini speech model to use automatically: a Flash TTS model (newest first), never "Pro" (no free tier). */
export function pickGeminiTtsModel(ids: string[]): string | null {
  const ok = ids.filter((id) => /tts/i.test(id) && /flash/i.test(id) && !/pro/i.test(id));
  ok.sort((a, b) => b.localeCompare(a, "en", { numeric: true }) || a.length - b.length);
  return ok[0] ?? null;
}
