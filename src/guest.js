// A thread that several of the shell's helpers share (see threads.js). Loaded with the port of its own, each of them
// takes parentPort and workerData from here as it would from worker_threads.
const { parentPort } = require('worker_threads');

let coming = null; // the helper being loaded: { port, workerData }
module.exports = {
  get parentPort() { return coming.port; },
  get workerData() { return coming.workerData; },
};

parentPort.on('message', ({ id, file, port, workerData }) => {
  coming = { port, workerData };
  delete require.cache[file]; // it was here before and has stopped
  port.once('close', () => parentPort.postMessage({ left: id }));
  require(file);
});
