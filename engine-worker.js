// Web Worker hosting the Rapfi WebAssembly engine (single-thread build).
// Message in:  { id, cmds: string[] }  — each entry is one protocol command;
//              a BOARD block must be one entry (lines joined with "\n").
// Message out: { id, lines: string[] } | { ready: true } | { error }
const ENGINE = 'rapfi-single-simd128';
let lines = [];
self.importScripts(`engine/${ENGINE}.js`);
const ready = self.Rapfi({
  locateFile: (p) => `engine/${p}`,
  onReceiveStdout: (l) => lines.push(l),
  onReceiveStderr: () => {},
  onExit: () => {},
});
ready.then(() => self.postMessage({ ready: true }), (e) => self.postMessage({ error: String(e) }));

self.onmessage = async (ev) => {
  const { id, cmds } = ev.data;
  try {
    const mod = await ready;
    lines = [];
    for (const c of cmds) mod.sendCommand(c);
    self.postMessage({ id, lines });
  } catch (e) {
    self.postMessage({ id, error: String(e) });
  }
};
