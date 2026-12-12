// Takes the request lock: creates the key only if it does not exist yet, and
// gives it its expiry in the same command (SET key 1 NX EX seconds).
//
// n8n's Redis node cannot do this in one step. Its Increment operation sets
// the expiry again on every call, so each refused request would make the lock
// last longer. Here a refused request changes nothing.
// Used for films and for TV. The app, name and lock key it was given are passed
// on, so the steps after it can use them whichever branch they came from.
// Output: { acquired: true or false, app, name, note, lock_key }. Fails if Valkey
// does not answer.

const net = require('net');

const settings = $('Settings').first().json;
const { app, name, lock_key: key } = $input.first().json;
// What the reply that the request was added says about subtitles, or nothing.
const note = $input.first().json.note ?? '';
const args = ['SET', key, '1', 'NX', 'EX', String(settings.lock_ttl)];

// The Redis protocol: the number of parts, then each part with its length.
const command = `*${args.length}\r\n` + args.map((part) => `$${part.length}\r\n${part}\r\n`).join('');

const answer = await new Promise((resolve, reject) => {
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

// "+OK": the key was created. "$-1" or "_": it already existed.
if (answer === '+OK') return [{ json: { acquired: true, app, name, note, lock_key: key } }];
if (answer === '$-1' || answer === '_') return [{ json: { acquired: false, app, name, note, lock_key: key } }];
throw new Error(`Unexpected answer from Valkey: ${answer}`);
