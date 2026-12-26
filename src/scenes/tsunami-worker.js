// Runs in a worker: computes the water while the page loads its pictures. Message in: quality tier. Messages out: { progress } and at the end { result }.
import { buffersOf, startWater } from './tsunami-water.js';

self.onmessage = (e) => {
  const job = startWater(e.data); self.postMessage({ progress: 0 });
  while (!job.work(80)) self.postMessage({ progress: job.progress() });
  const result = job.result(); self.postMessage({ result }, buffersOf(result));
};
