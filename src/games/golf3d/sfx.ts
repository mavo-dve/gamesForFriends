/** Effetti sonori sintetizzati (niente file audio da scaricare). */
export class Sfx {
  muted = false;
  private ac: AudioContext | null = null;

  /** Il browser permette l'audio solo dopo un tocco dell'utente. */
  unlock() {
    if (!this.ac) {
      try { this.ac = new AudioContext(); } catch { return; }
    }
    if (this.ac.state === 'suspended') void this.ac.resume();
  }

  private tone(freq: number, dur: number, type: OscillatorType, vol: number, slideTo?: number, delay = 0) {
    const ac = this.ac;
    if (!ac || this.muted) return;
    const t = ac.currentTime + delay;
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(ac.destination);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private noise(dur: number, vol: number, freq: number) {
    const ac = this.ac;
    if (!ac || this.muted) return;
    const len = Math.floor(ac.sampleRate * dur);
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ac.createBufferSource();
    src.buffer = buf;
    const f = ac.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = freq;
    const g = ac.createGain();
    g.gain.value = vol;
    src.connect(f).connect(g).connect(ac.destination);
    src.start();
  }

  putt(power: number) { this.tone(900 - power * 300, 0.07, 'triangle', 0.35); this.noise(0.05, 0.25, 3000); }
  hit(speed: number) { this.tone(260, 0.06, 'square', Math.min(0.12, speed * 0.02)); }
  bump() { this.tone(420, 0.25, 'sine', 0.3, 900); }
  sink() {
    this.tone(300, 0.12, 'sine', 0.3, 120);
    [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.18, 'triangle', 0.18, undefined, 0.15 + i * 0.09));
  }
  burn() { this.noise(0.7, 0.45, 2500); this.tone(160, 0.5, 'sawtooth', 0.12, 60); }
  jump() { this.tone(220, 0.35, 'sine', 0.3, 880); }
  portal() { [440, 660, 880, 1320].forEach((f, i) => this.tone(f, 0.12, 'sine', 0.12, f * 1.5, i * 0.05)); }
  splash(water: boolean) { if (water) this.noise(0.6, 0.5, 1200); else this.tone(200, 0.3, 'sawtooth', 0.12, 80); }
}
