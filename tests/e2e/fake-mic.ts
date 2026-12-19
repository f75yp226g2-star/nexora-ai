/**
 * Test-only microphone: getUserMedia returns a tone the test switches on and off, so voice
 * activity detection, turn submission and barge-in can be driven deterministically.
 * window.__talk(true|false) — speak / be quiet; window.__micTracks — every track handed out.
 */
export const FAKE_MIC = `
(() => {
  const tracks = [];
  window.__micTracks = tracks;
  window.__gum = 0;
  let gain = null;
  window.__talk = (on) => { if (gain) gain.gain.value = on ? 0.6 : 0.0006; };
  navigator.mediaDevices.getUserMedia = async () => {
    window.__gum++;
    const ac = new AudioContext();
    await ac.resume();
    const osc = ac.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.value = 180;
    gain = ac.createGain();
    gain.gain.value = 0.0006;
    const dest = ac.createMediaStreamDestination();
    osc.connect(gain).connect(dest);
    osc.start();
    dest.stream.getTracks().forEach((t) => tracks.push(t));
    return dest.stream;
  };
})();
`;
