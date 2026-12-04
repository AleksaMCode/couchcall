// Gives up this request's turn to change what Sonarr monitors for the show:
// removes the key that "Lock the show" created.
//
// The key is removed only if it still holds this request's token. If this
// request took longer than the key lasts, the key has expired and another
// request may hold a new one under the same name. Removing that one would let
// a third request in while the second is still changing the show. Valkey
// compares and removes in one step (a script), so nothing can change the key
// in between.
//
// n8n's Redis node can only remove a key whatever its value, so this is done
// here.
// Output: { released: true or false }. False means the key was no longer this
// request's. Fails if Valkey does not answer; the key then expires by itself.

const net = require('net');

const REMOVE_IF_MINE = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

const settings = $('Settings').first().json;
const lock = $('Lock the show').first().json;
const args = ['EVAL', REMOVE_IF_MINE, '1', lock.show_lock_key, lock.show_lock_token];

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

// ":1": the key was removed. ":0": it was not this request's any more.
if (answer === ':1') return [{ json: { released: true } }];
if (answer === ':0') return [{ json: { released: false } }];
throw new Error(`Unexpected answer from Valkey: ${answer}`);
