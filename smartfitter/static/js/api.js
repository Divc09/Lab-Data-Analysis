// JSON API client. Every call shows in the status bar while it runs.
import { reportError, errorSettled } from './util.js';

const running = []; // labels of the calls in flight, oldest first
const listeners = new Set();
export const onBusy = (fn) => listeners.add(fn);
// The status bar reads this on every redraw, so a redraw never hides work that is still running.
export const busyState = () => ({ count: running.length, label: [...running].reverse().find((l) => l.named)?.text || '' });
const notify = () => listeners.forEach((fn) => fn());

// A failed call is reported in the persistent error tray unless quiet; `retry` redoes the caller's whole action.
export async function call(name, args = {}, { quiet = false, label = '', retry = null } = {}) {
  const entry = { text: label || name, named: !!label };
  running.push(entry);
  notify();
  try {
    const res = await fetch(`/api/${name}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
    const body = await res.json();
    if (!body.ok) {
      const err = new Error(body.error || 'Request failed');
      err.trace = body.trace;
      throw err;
    }
    if (label) errorSettled(label);
    return body.result;
  } catch (err) {
    err.reported = !quiet;
    if (!quiet) reportError({ title: label || name, message: err.message, trace: err.trace || '', context: { call: name, path: args.path, detector: args.detector, mode: args.mode }, retry });
    console.error(name, err, err.trace || '');
    throw err;
  } finally {
    running.splice(running.indexOf(entry), 1);
    notify();
  }
}
