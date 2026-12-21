// AudioWorklet: собирает отсчёты пачками по ~0.25 с и отдаёт в основной поток.
class PcmCollector extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(4000);
    this.n = 0;
    this.port.onmessage = (e) => {
      if (e.data === "flush") {
        this.port.postMessage({ flushed: this.buf.slice(0, this.n) });
        this.n = 0;
      }
    };
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.n++] = ch[i];
        if (this.n === this.buf.length) {
          this.port.postMessage(this.buf);
          this.buf = new Float32Array(4000);
          this.n = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor("pcm-collector", PcmCollector);
