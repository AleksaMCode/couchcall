// Waits for its turn to change what Sonarr monitors for this show.
//
// Two requests for different seasons of one show do not block each other with
// the request lock, and Sonarr can lose one of two changes to the same show
// that arrive at the same moment. So the monitoring steps for one show run one
// request at a time: this step creates a key for the show, and "Unlock the
// show" removes it. While another request holds the key, this step tries again
// a few times a second.
//
// The key expires by itself after HOLD_SECONDS, in case the request holding it
// stops before removing it. The wait is longer than that, so a request that
// finds the key taken still gets its turn.
// Output: the item it was given. Fails if Valkey does not answer, or if the
// show stays taken.

const net = require('net');

const HOLD_SECONDS = 20;
const WAIT_MS = 25000;
const PAUSE_MS = 250;

const settings = $('Settings').first().json;
const chosen = $('Choose the episodes').last().json;
const args = ['SET', `couchcall:show:${chosen.series_id}`, '1', 'NX', 'EX', String(HOLD_SECONDS)];

// The Redis protocol: the number of parts, then each part with its length.
const command = `*${args.length}\r\n` + args.map((part) => `$${part.length}\r\n${part}\r\n`).join('');

const attempt = () =>
  new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: settings.valkey_host, port: settings.valkey_port });
    let received = '';
    socket.setTimeout(5000);
    socket.on('connect', () => socket.write(command));
    socket.on('data', (chunk) => {
      received += chunk.toString();
      if (received.includes('\r\n')) {
        socket.end();
        resolve(received.trim());
      }
    });
    socket.on('timeout', () => socket.destroy(new Error('Valkey did not answer in time')));
    socket.on('error', reject);
    // A connection that closes without a complete answer raises no error by
    // itself. Rejecting after the answer was already accepted has no effect.
    socket.on('close', () => reject(new Error('Valkey closed the connection before answering')));
  });

const started = Date.now();
for (;;) {
  const answer = await attempt();
  // "+OK": the key was created. "$-1" or "_": another request holds it.
  if (answer === '+OK') return $input.all();
  if (answer !== '$-1' && answer !== '_') throw new Error(`Unexpected answer from Valkey: ${answer}`);
  if (Date.now() - started > WAIT_MS) throw new Error('Another request for this show did not finish in time');
  await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
}
