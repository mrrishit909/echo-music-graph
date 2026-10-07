// Web Audio playback with an analyser. The analyser drives the visuals (band energies, kick onsets); because the audio is
// synthesised we also know every kick's true time, so the lag between a visual pulse and the audible beat is measured, not assumed.

export interface Bands { low: number; mid: number; high: number; onset: boolean }
export interface SyncStats { pulses: number; onKick: number; medianLagMs: number | null; p95AbsLagMs: number | null; outputLatencyMs: number | null }

class Engine {
  ctx: AudioContext | null = null;
  analyser: AnalyserNode | null = null;
  src: AudioBufferSourceNode | null = null;
  startCtxTime = 0;
  beats: number[] = [];
  durationS = 0;
  private freq = new Uint8Array(512);
  private wave = new Float32Array(1024);
  private lowHist: number[] = [];
  private lastOnset = 0;
  lags: number[] = [];
  onEnded: (() => void) | null = null;

  async play(pcm: Float32Array, sr: number, beats: number[]) {
    this.stop();
    this.ctx ??= new AudioContext({ latencyHint: "interactive" });
    if (this.ctx.state === "suspended") await this.ctx.resume();
    const buf = this.ctx.createBuffer(1, pcm.length, sr);
    buf.copyToChannel(pcm as Float32Array<ArrayBuffer>, 0);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.analyser.smoothingTimeConstant = 0.2;
    this.src = this.ctx.createBufferSource();
    this.src.buffer = buf;
    this.src.connect(this.analyser).connect(this.ctx.destination);
    this.startCtxTime = this.ctx.currentTime + 0.05;
    this.src.start(this.startCtxTime);
    this.src.onended = () => { this.onEnded?.(); };
    this.beats = beats;
    this.durationS = pcm.length / sr;
    this.lowHist = [];
    this.lags = [];
  }
  stop() { if (this.src) this.src.onended = null; try { this.src?.stop(); } catch { /* not started */ } this.src?.disconnect(); this.src = null; }
  pause() { void this.ctx?.suspend(); }
  resume() { void this.ctx?.resume(); }
  get playing() { return !!this.src; }
  /** seconds into the clip that are audible right now (output latency included) */
  position() {
    if (!this.ctx || !this.src) return 0;
    return this.ctx.currentTime - this.startCtxTime - (this.ctx.outputLatency || this.ctx.baseLatency || 0);
  }

  /** Read the analyser once per frame. An onset is a jump of short-term loudness (time-domain RMS) over its recent average:
   *  the kick is the loudest transient in these tracks. */
  read(): Bands {
    if (!this.analyser || !this.ctx) return { low: 0, mid: 0, high: 0, onset: false };
    this.analyser.getByteFrequencyData(this.freq);
    const bin = this.ctx.sampleRate / this.analyser.fftSize;
    const band = (a: number, b: number) => { let s = 0, n = 0; for (let i = Math.floor(a / bin); i < Math.min(this.freq.length, Math.ceil(b / bin)); i++) { s += this.freq[i]; n++; } return n ? s / n / 255 : 0; };
    const low = band(30, 150), mid = band(150, 2000), high = band(2000, 8000);
    this.analyser.getFloatTimeDomainData(this.wave);
    let e = 0;
    for (let i = this.wave.length - 256; i < this.wave.length; i++) e += this.wave[i] * this.wave[i]; // the newest ~5 ms
    const rms = Math.sqrt(e / 256);
    const avg = this.lowHist.length ? this.lowHist.reduce((a, b) => a + b, 0) / this.lowHist.length : rms;
    this.lowHist.push(rms); if (this.lowHist.length > 8) this.lowHist.shift();
    const now = performance.now();
    const onset = rms > avg * 1.6 && rms > 0.03 && now - this.lastOnset > 150;
    if (onset) { this.lastOnset = now; this.measure(now); }
    return { low, mid, high, onset };
  }

  /** Lag between this visual pulse and the nearest true kick, as heard (getOutputTimestamp maps audio time to page time). */
  private measure(perfNow: number) {
    if (!this.ctx || !this.beats.length) return;
    const ts = this.ctx.getOutputTimestamp?.();
    let audible: number;
    if (ts && ts.contextTime !== undefined && ts.performanceTime) audible = ts.contextTime - this.startCtxTime + (perfNow - ts.performanceTime) / 1000;
    else audible = this.position();
    let best = Infinity;
    for (const b of this.beats) if (Math.abs(audible - b) < Math.abs(best)) best = audible - b;
    this.lags.push(best * 1000);
  }

  /** Lag statistics over pulses within 100 ms of a true kick; other pulses (snares, loud chords) are counted but not paired. */
  stats(): SyncStats {
    const l = this.lags.filter((x) => Math.abs(x) <= 100).sort((a, b) => a - b), abs = l.map(Math.abs).sort((a, b) => a - b);
    return { pulses: this.lags.length, onKick: l.length, medianLagMs: l.length ? +l[Math.floor(l.length / 2)].toFixed(1) : null, p95AbsLagMs: abs.length ? +abs[Math.min(abs.length - 1, Math.floor(abs.length * 0.95))].toFixed(1) : null,
      outputLatencyMs: this.ctx ? +(((this.ctx.outputLatency || 0) + (this.ctx.baseLatency || 0)) * 1000).toFixed(1) : null };
  }
}

export const audio = new Engine();
