// Issue #35 fix pass: Node's fetch keeps an aborted connect open, and the process alive, until undici's
// 10 s connect timeout (nodejs/undici#4405). 10.255.255.1 is unroutable here, so the SYN gets no answer.
const t0 = performance.now();
const ms = () => Math.round(performance.now() - t0);
console.log(`node ${process.version}, undici ${process.versions.undici}`);
const stop = new AbortController();
setTimeout(() => stop.abort(), 500);
try {
  await fetch('http://10.255.255.1:8788/__probe/release', {
    signal: AbortSignal.any([stop.signal, AbortSignal.timeout(1000)]),
  });
} catch (error) {
  console.log(`fetch rejected after ${ms()} ms: ${error.name}`);
}
process.on('exit', () => console.log(`process exited after ${ms()} ms`));
