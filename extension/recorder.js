// Запись с микрофона в Float32 16 кГц моно. Используется в offscreen и на странице настроек.

export class Recorder {
  constructor() {
    this.chunks = [];
    this.level = 0;
  }

  async start() {
    this.chunks = [];
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    // Chrome сам пересэмплирует поток микрофона в 16 кГц.
    this.ctx = new AudioContext({ sampleRate: 16000 });
    await this.ctx.audioWorklet.addModule(chrome.runtime.getURL("recorder-worklet.js"));
    this.src = this.ctx.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(this.ctx, "pcm-collector");
    this.node.port.onmessage = (e) => {
      if (e.data.flushed) {
        this.chunks.push(e.data.flushed);
        this._onFlush?.();
        return;
      }
      const buf = e.data;
      this.chunks.push(buf);
      let peak = 0;
      for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i]));
      this.level = peak;
    };
    this.src.connect(this.node);
    this.startedAt = performance.now();
  }

  get seconds() {
    return this.startedAt ? (performance.now() - this.startedAt) / 1000 : 0;
  }

  async stop() {
    // небольшой «хвост», чтобы не обрезать последнее слово
    await new Promise((r) => setTimeout(r, 150));
    this.src?.disconnect();
    if (this.node) {
      await new Promise((r) => {
        this._onFlush = r;
        this.node.port.postMessage("flush");
        setTimeout(r, 300);
      });
    }
    this.node?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    await this.ctx?.close();
    const total = this.chunks.reduce((n, c) => n + c.length, 0);
    const out = new Float32Array(total);
    let off = 0;
    for (const c of this.chunks) {
      out.set(c, off);
      off += c.length;
    }
    this.chunks = [];
    this.startedAt = 0;
    return out;
  }
}
