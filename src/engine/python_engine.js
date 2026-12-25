// One engine: the builder's gate arithmetic is done by the sansqrit Python package (module sansqrit.builder_a46).
// SANSQRIT_BUILDER_ENGINE=js uses the arithmetic built into the builder instead; it is never chosen on its own.
// PYTHON names the interpreter that has sansqrit installed.
import { Worker, MessageChannel, receiveMessageOnPort } from 'worker_threads';

export const ENGINE = process.env.SANSQRIT_BUILDER_ENGINE || 'python';
if (ENGINE !== 'python' && ENGINE !== 'js') throw new Error(`SANSQRIT_BUILDER_ENGINE must be "python" or "js", not "${ENGINE}"`);
const PYTHON = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const TIMEOUT_MS = 120000;
let running = null;

function start() {
  const flag = new Int32Array(new SharedArrayBuffer(4));
  const { port1, port2 } = new MessageChannel();
  const worker = new Worker(new URL('./python_worker.js', import.meta.url), { workerData: { flag, port: port2, python: PYTHON }, transferList: [port2] });
  worker.unref();
  return { worker, port: port1, flag };
}

export function runInPython(request) {
  running = running || start();
  const { worker, port, flag } = running;
  Atomics.store(flag, 0, 0);
  port.postMessage(JSON.stringify(request));
  if (Atomics.wait(flag, 0, 0, TIMEOUT_MS) === 'timed-out') {
    worker.terminate(); running = null;
    throw new Error('Python engine did not answer in time');
  }
  const answer = JSON.parse(receiveMessageOnPort(port).message);
  if (answer.unavailable) {
    worker.terminate(); running = null;
    throw new Error(`Python engine unavailable (${answer.unavailable.trim()}). Install sansqrit for "${PYTHON}" or set PYTHON; ` +
      'SANSQRIT_BUILDER_ENGINE=js uses the built-in arithmetic instead.');
  }
  if (answer.error) throw new Error(`Python engine: ${answer.error}`);
  return answer;
}
