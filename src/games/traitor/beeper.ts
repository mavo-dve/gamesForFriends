/** Suoni sintetizzati per Infiltrato a bordo. */
export class Beeper {
  muted = false;
  private ac: AudioContext | null = null;

  unlock() {
    if (!this.ac) { try { this.ac = new AudioContext(); } catch { return; } }
    if (this.ac.state === 'suspended') void this.ac.resume();
  }

  private tone(freq: number, dur: number, type: OscillatorType, vol: number, slideTo?: number, delay = 0) {
    const ac = this.ac;
    if (!ac || this.muted) return;
    const t = ac.currentTime + delay;
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(ac.destination);
    o.start(t); o.stop(t + dur + 0.02);
  }

  kill() { this.tone(180, 0.35, 'sawtooth', 0.25, 60); this.tone(900, 0.12, 'square', 0.12, 300, 0.02); }
  alarm() { for (let i = 0; i < 3; i++) { this.tone(620, 0.22, 'square', 0.14, undefined, i * 0.32); this.tone(880, 0.12, 'square', 0.12, undefined, i * 0.32 + 0.16); } }
  task() { [660, 880, 1320].forEach((f, i) => this.tone(f, 0.12, 'triangle', 0.18, undefined, i * 0.07)); }
  vote() { this.tone(520, 0.1, 'triangle', 0.2); }
  eject() { this.tone(400, 1.6, 'sine', 0.18, 60); }
  win() { [523, 659, 784, 1046, 1318].forEach((f, i) => this.tone(f, 0.25, 'triangle', 0.18, undefined, i * 0.12)); }
  lose() { [392, 330, 262, 196].forEach((f, i) => this.tone(f, 0.35, 'sawtooth', 0.12, undefined, i * 0.2)); }
}
