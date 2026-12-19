import { describe, expect, it } from "vitest";
import { mediaErrorCode, micSupport, pickEngine, rms, speechErrorCode, unsupportedCode } from "@/lib/client/microphone";
import { AUDIO_MAX_BYTES, detectAudio, extensionForMime, pickRecorderMime } from "@/lib/audio-rules";

const md = { getUserMedia: () => Promise.resolve() };
const nav = { mediaDevices: md } as unknown as Navigator;
class Rec {}

describe("microphone support", () => {
  it("prefers Web Speech in a secure context", () => {
    const s = micSupport({ isSecureContext: true, webkitSpeechRecognition: Rec, MediaRecorder: Rec, navigator: nav });
    expect(s).toEqual({ speech: true, recorder: true, secure: true });
    expect(pickEngine(s)).toBe("speech");
  });
  it("falls back to MediaRecorder without Web Speech (iOS WebViews) or when speech is broken", () => {
    const s = micSupport({ isSecureContext: true, MediaRecorder: Rec, navigator: nav });
    expect(pickEngine(s)).toBe("recorder");
    expect(pickEngine({ speech: true, recorder: true, secure: true }, true)).toBe("recorder");
  });
  it("offers nothing on http:// pages and says why", () => {
    const s = micSupport({ isSecureContext: false, SpeechRecognition: Rec, MediaRecorder: Rec, navigator: nav });
    expect(pickEngine(s)).toBeNull();
    expect(unsupportedCode(s)).toBe("mic_insecure");
    expect(unsupportedCode({ speech: false, recorder: false, secure: true })).toBe("voice_unsupported");
  });
});

describe("microphone errors", () => {
  it("maps Web Speech errors", () => {
    expect(speechErrorCode("not-allowed")).toBe("mic_denied");
    expect(speechErrorCode("service-not-allowed")).toBe("voice_service_off");
    expect(speechErrorCode("audio-capture")).toBe("mic_unavailable");
    expect(speechErrorCode("no-speech")).toBe("voice_no_speech");
    expect(speechErrorCode("aborted")).toBeNull();
    expect(speechErrorCode("something-new")).toBe("voice_failed");
  });
  it("maps getUserMedia / MediaRecorder DOMException names", () => {
    expect(mediaErrorCode({ name: "NotAllowedError" })).toBe("mic_denied");
    expect(mediaErrorCode({ name: "NotFoundError" })).toBe("mic_unavailable");
    expect(mediaErrorCode({ name: "NotReadableError" })).toBe("mic_busy");
    expect(mediaErrorCode({ name: "AbortError" })).toBe("mic_busy");
    expect(mediaErrorCode(new Error("x"))).toBe("voice_failed");
  });
});

describe("audio formats", () => {
  it("recognises recorder output by its bytes", () => {
    expect(detectAudio(Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2]))?.ext).toBe("webm");
    expect(detectAudio(Buffer.from("OggS\0\0"))?.ext).toBe("ogg");
    expect(detectAudio(Buffer.concat([Buffer.from([0, 0, 0, 0x1c]), Buffer.from("ftypM4A ")]))).toEqual({ mime: "audio/mp4", ext: "m4a" });
    expect(detectAudio(Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WAVE")]))?.ext).toBe("wav");
    expect(detectAudio(Buffer.from("ID3\x03"))?.ext).toBe("mp3");
    expect(detectAudio(Uint8Array.from([0xff, 0xf1, 0x50]))?.ext).toBe("aac");
  });
  it("rejects non-audio and image containers", () => {
    expect(detectAudio(Buffer.from("hello world"))).toBeNull();
    expect(detectAudio(Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypheic")]))).toBeNull();
    expect(detectAudio(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
  });
  it("picks the first recorder format the browser supports (Safari: MP4)", () => {
    expect(pickRecorderMime((t) => t.startsWith("audio/mp4"))).toBe("audio/mp4;codecs=mp4a.40.2");
    expect(pickRecorderMime((t) => t === "audio/webm")).toBe("audio/webm");
    expect(pickRecorderMime(() => { throw new Error("old Safari"); })).toBe("");
    expect(extensionForMime("audio/mp4")).toBe("m4a");
    expect(AUDIO_MAX_BYTES).toBe(10 * 1024 * 1024);
  });
  it("measures signal level", () => {
    expect(rms(new Float32Array(8))).toBe(0);
    expect(rms(Float32Array.from([0.5, -0.5, 0.5, -0.5]))).toBeCloseTo(0.5);
  });
});
