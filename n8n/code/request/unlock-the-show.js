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
//
// This step also runs when a step since "Lock the show" failed, and when
// "Check the episodes again" stopped the request with a reply of its own, so
// that the next request for the show does not have to wait for the key to
// expire. It passes on whether the monitoring was done, and "Monitoring
// worked?" then continues with the search or with the reply that fits.
//
// A Valkey that does not answer is not a reason to stop the request: the key
// expires by itself. So that is reported in the output instead of failing.
// Output: { monitored: true or false, stopped: true or false, released:
// true or false }. "released" is false when the key was no longer this
// request's, or when Valkey did not answer; release_error then says why.

const net = require('net');

const REMOVE_IF_MINE =
  "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

const settings = $('Settings').first().json;
const lock = $('Lock the show').first().json;
const args = ['EVAL', REMOVE_IF_MINE, '1', lock.show_lock_key, lock.show_lock_token];

// The Redis protocol: the number of parts, then each part with its length.
const command = `*${args.length}\r\n` + args.map((part) => `$${part.length}\r\n${part}\r\n`).join('');

// A failed step hands over an item that describes its error. "Check the
// episodes again" hands over its own item, with its reply, when it stopped
// the request.
const items = $input.all().map((item) => item.json);
const stopped = items.some((item) => item.recheck !== undefined && item.recheck !== 'ok');
const monitored = !stopped && !items.some((item) => item.error !== undefined);

const ask = () =>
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

let answer;
try {
  answer = await ask();
} catch (error) {
  return [{ json: { monitored, stopped, released: false, release_error: error.message } }];
}

// ":1": the key was removed. ":0": it was not this request's any more.
if (answer === ':1') return [{ json: { monitored, stopped, released: true } }];
if (answer === ':0') return [{ json: { monitored, stopped, released: false } }];
return [{ json: { monitored, stopped, released: false, release_error: `Unexpected answer from Valkey: ${answer}` } }];
