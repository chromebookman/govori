// Запись с микрофона в Float32 16 кГц моно. Живёт в offscreen-документе.

export class Recorder {
  constructor() {
    this.reset();
    this.onlevel = null; // (rms) каждые 50 мс
    this.onended = null; // микрофон отключили
  }

  reset() {
    this.chunks = [];
    this.samples = 0;
    this.paused = false;
    this.mic = "";
    this.quiet = 0; // сколько секунд подряд полная тишина
  }

  async start(deviceId) {
    this.reset();
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true,
        // ideal: если этот микрофон отключён, Chrome возьмёт обычный
        ...(deviceId ? { deviceId: { ideal: deviceId } } : {}),
      },
    });
    try {
      const track = this.stream.getAudioTracks()[0];
      this.mic = track.label;
      track.onended = () => this.onended?.();
      // Chrome сам пересэмплирует поток микрофона в 16 кГц.
      this.ctx = new AudioContext({ sampleRate: 16000 });
      await this.ctx.audioWorklet.addModule(chrome.runtime.getURL("recorder-worklet.js"));
      this.src = this.ctx.createMediaStreamSource(this.stream);
      this.node = new AudioWorkletNode(this.ctx, "pcm-collector");
      this.node.port.onmessage = (e) => {
        if (e.data.flushed) {
          this.push(e.data.flushed);
          this._onFlush?.();
        } else this.push(e.data);
      };
      this.src.connect(this.node);
    } catch (e) {
      this.release();
      throw e;
    }
  }

  push(buf) {
    if (this.paused || !buf.length) return;
    this.chunks.push(buf);
    this.samples += buf.length;
    let s = 0;
    for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
    const rms = Math.sqrt(s / buf.length);
    this.quiet = rms < 0.0015 ? this.quiet + buf.length / 16000 : 0;
    this.onlevel?.(rms);
  }

  get seconds() {
    return this.samples / 16000;
  }

  release() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ctx?.close().catch(() => {});
    this.stream = this.ctx = this.src = this.node = null;
  }

  async stop() {
    // небольшой «хвост», чтобы не обрезать последнее слово
    if (!this.paused) await new Promise((r) => setTimeout(r, 150));
    this.src?.disconnect();
    if (this.node) {
      await new Promise((r) => {
        this._onFlush = r;
        this.node.port.postMessage("flush");
        setTimeout(r, 300);
      });
    }
    this.node?.disconnect();
    this.release();
    const out = new Float32Array(this.samples);
    let off = 0;
    for (const c of this.chunks) {
      out.set(c, off);
      off += c.length;
    }
    this.reset();
    return out;
  }
}
