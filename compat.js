// Small polyfills so older phone browsers (iOS Safari < 15.4, old Android WebView) can run the engines.
(function () {
  if (typeof AbortSignal !== 'undefined' && !AbortSignal.prototype.throwIfAborted) {
    AbortSignal.prototype.throwIfAborted = function () {
      if (this.aborted) {
        let e;
        try { e = new DOMException('Aborted', 'AbortError'); }
        catch (_) { e = new Error('Aborted'); e.name = 'AbortError'; }
        throw e;
      }
    };
  }
  const at = function (n) {
    n = Math.trunc(n) || 0;
    if (n < 0) n += this.length;
    return n < 0 || n >= this.length ? undefined : this[n];
  };
  for (const C of [Array, String, Uint8Array, Uint16Array, Uint32Array, Int8Array, Int16Array, Int32Array, Float32Array, Float64Array]) {
    if (C && !C.prototype.at) Object.defineProperty(C.prototype, 'at', { value: at, writable: true, configurable: true });
  }
  if (typeof Blob !== 'undefined' && !Blob.prototype.arrayBuffer) {
    Blob.prototype.arrayBuffer = function () {
      return new Promise((res, rej) => {
        const r = new FileReader();
        r.onload = () => res(r.result);
        r.onerror = () => rej(r.error);
        r.readAsArrayBuffer(this);
      });
    };
  }
  if (typeof Blob !== 'undefined' && !Blob.prototype.text) {
    Blob.prototype.text = function () { return this.arrayBuffer().then(b => new TextDecoder().decode(b)); };
  }
})();
