// Runs a module in a worker. In the single-file build its code is inlined: window.__WORKERS maps the path of the module to its text (see tools/build.mjs).
/** Resolves with the result the worker sends. Rejects when workers are not allowed here or when it shows no sign of life; the caller then does the work itself. */
export function runInWorker(path, data, onProgress = () => {}, patience = 6000) {
  return new Promise((done, fail) => {
    const code = window.__WORKERS && window.__WORKERS[path]; if (!code && window.__ASSETS) throw new Error('worker not in this build: ' + path);
    const url = code ? URL.createObjectURL(new Blob([code], { type: 'text/javascript' })) : path, w = new Worker(url, code ? undefined : { type: 'module' });
    const end = (fn, v) => { clearTimeout(timer); w.terminate(); if (code) URL.revokeObjectURL(url); fn(v); }, timer = setTimeout(() => end(fail, new Error('worker does not answer')), patience);
    w.onerror = (e) => { e.preventDefault(); end(fail, new Error(e.message || 'worker failed')); }; w.onmessageerror = () => end(fail, new Error('worker message'));
    w.onmessage = (e) => { clearTimeout(timer); if (e.data.result) end(done, e.data.result); else onProgress(e.data.progress); };
    w.postMessage(data);
  });
}
