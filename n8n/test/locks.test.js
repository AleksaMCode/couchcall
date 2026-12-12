'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { runNode } = require('./helpers');

const REQUEST = 'request/lock-the-request.js';
const SHOW = 'request/lock-the-show.js';
const UNLOCK = 'request/unlock-the-show.js';

// A stand-in for the "net" module. Each connection answers with the next
// entry of "answers": a string that Valkey would send, 'close' for a
// connection that ends without an answer, or 'error' for one that fails.
const fakeNet = (answers) => {
  const net = {
    connections: [],
    commands: [],
    createConnection(options) {
      const socket = new EventEmitter();
      const answer = answers[net.connections.length];
      net.connections.push(options);
      socket.setTimeout = () => {};
      socket.end = () => setImmediate(() => socket.emit('close'));
      socket.destroy = (error) => setImmediate(() => socket.emit('error', error));
      socket.write = (command) => {
        net.commands.push(command);
        setImmediate(() => {
          if (answer === 'close') socket.emit('close');
          else if (answer === 'error') socket.emit('error', new Error('connection refused'));
          else socket.emit('data', Buffer.from(answer));
        });
      };
      setImmediate(() => socket.emit('connect'));
      return socket;
    },
  };
  return net;
};

const SETTINGS = [{ valkey_host: 'valkey', valkey_port: 6379, lock_ttl: 3600 }];

const lockRequest = (net) =>
  runNode(REQUEST, {
    input: [{ app: 'Radarr', name: 'Copper Sky (1995)', lock_key: 'couchcall:req:movie:949', body: {} }],
    nodes: { Settings: SETTINGS },
    modules: { net },
  });

test('request lock: taken when Valkey creates the key', async () => {
  const net = fakeNet(['+OK\r\n']);
  const [out] = await lockRequest(net);
  assert.deepEqual(out, {
    acquired: true,
    app: 'Radarr',
    name: 'Copper Sky (1995)',
    note: '',
    lock_key: 'couchcall:req:movie:949',
  });
  assert.deepEqual(net.connections, [{ host: 'valkey', port: 6379 }]);
  // One command that creates the key only if it is absent, with its expiry.
  assert.deepEqual(net.commands, [
    '*6\r\n$3\r\nSET\r\n$23\r\ncouchcall:req:movie:949\r\n$1\r\n1\r\n$2\r\nNX\r\n$2\r\nEX\r\n$4\r\n3600\r\n',
  ]);
});

test('request lock: refused when the key exists, in either protocol version', async () => {
  for (const answer of ['$-1\r\n', '_\r\n']) {
    const [out] = await lockRequest(fakeNet([answer]));
    assert.equal(out.acquired, false);
    assert.equal(out.lock_key, 'couchcall:req:movie:949');
  }
});

test('request lock: fails on an unexpected answer, an error, or a connection closed early', async () => {
  await assert.rejects(lockRequest(fakeNet(['-ERR wrong number of arguments\r\n'])), /Unexpected answer from Valkey/);
  await assert.rejects(lockRequest(fakeNet(['error'])), /connection refused/);
  await assert.rejects(lockRequest(fakeNet(['close'])), /closed the connection before answering/);
});

const lockShow = (net) =>
  runNode(SHOW, {
    input: [{ acquired: true, app: 'Sonarr' }],
    nodes: { Settings: SETTINGS, 'Choose the episodes': [{ series_id: 7 }] },
    modules: { net },
  });

// The parts of a command in the Redis protocol, without their lengths.
const parts = (command) => command.split('\r\n').filter((line, index) => index > 0 && index % 2 === 0);

test('show lock: passes its item on with the key and its own token once the key is created', async () => {
  const net = fakeNet(['+OK\r\n']);
  const [out] = await lockShow(net);
  const [set, key, token, ...rest] = parts(net.commands[0]);
  assert.deepEqual([set, key, ...rest], ['SET', 'couchcall:show:7', 'NX', 'EX', '40']);
  assert.ok(token.length >= 10);
  assert.deepEqual(out, { acquired: true, app: 'Sonarr', show_lock_key: 'couchcall:show:7', show_lock_token: token });
});

test('show lock: every request uses a token of its own', async () => {
  const first = fakeNet(['+OK\r\n']);
  const second = fakeNet(['+OK\r\n']);
  await lockShow(first);
  await lockShow(second);
  assert.notEqual(parts(first.commands[0])[2], parts(second.commands[0])[2]);
});

test('show lock: outlasts the steps it protects', () => {
  const code = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'code', SHOW), 'utf8');
  const hold = Number(/const HOLD_SECONDS = (\d+);/.exec(code)[1]);
  const wait = Number(/const WAIT_MS = (\d+);/.exec(code)[1]);
  const workflow = require('../workflows/request.json');
  const node = (name) => workflow.nodes.find((candidate) => candidate.name === name);
  // Nothing else may run between taking the key and removing it.
  assert.deepEqual(
    workflow.connections['Lock the show'].main[0].map((to) => to.node),
    ['Get the episodes again'],
  );
  assert.deepEqual(
    workflow.connections['Get the episodes again'].main[0].map((to) => to.node),
    ['Check the episodes again'],
  );
  assert.deepEqual(
    workflow.connections['Check the episodes again'].main[0].map((to) => to.node),
    ['Anything left to fetch?'],
  );
  assert.deepEqual(
    workflow.connections['Anything left to fetch?'].main[0].map((to) => to.node),
    ['Monitor the show'],
  );
  assert.deepEqual(
    workflow.connections['Monitor the show'].main[0].map((to) => to.node),
    ['Monitor the episodes'],
  );
  assert.deepEqual(
    workflow.connections['Monitor the episodes'].main[0].map((to) => to.node),
    ['Unlock the show'],
  );
  const steps = ['Get the episodes again', 'Monitor the show', 'Monitor the episodes'].map(node);
  for (const step of steps) assert.ok(!step.retryOnFail, `${step.name} must not retry while the key is held`);
  const longest = steps.reduce((sum, step) => sum + step.parameters.options.timeout, 0);
  assert.ok(hold * 1000 >= longest + 5000, `the key lasts ${hold} s, the steps can take ${longest / 1000} s`);
  assert.ok(wait > hold * 1000);
});

test('show lock: tries again while another request holds the key', async () => {
  const net = fakeNet(['$-1\r\n', '_\r\n', '+OK\r\n']);
  const [out] = await lockShow(net);
  assert.equal(out.show_lock_key, 'couchcall:show:7');
  assert.equal(net.connections.length, 3);
});

test('show lock: fails when Valkey does not answer properly', async () => {
  await assert.rejects(lockShow(fakeNet(['close'])), /closed the connection before answering/);
  await assert.rejects(lockShow(fakeNet(['-ERR\r\n'])), /Unexpected answer from Valkey/);
});

const unlockShow = (net, input = [{ id: 1, monitored: true }]) =>
  runNode(UNLOCK, {
    input,
    nodes: {
      Settings: SETTINGS,
      'Lock the show': [{ show_lock_key: 'couchcall:show:7', show_lock_token: 'token-of-this-request' }],
    },
    modules: { net },
  });

test('show unlock: asks Valkey to remove the key only while it holds the token of this request', async () => {
  const net = fakeNet([':1\r\n']);
  assert.deepEqual(await unlockShow(net), [{ monitored: true, stopped: false, released: true }]);
  const [evalCommand, script, keys, key, token] = parts(net.commands[0]);
  assert.deepEqual([evalCommand, keys, key, token], ['EVAL', '1', 'couchcall:show:7', 'token-of-this-request']);
  assert.match(script, /get', KEYS\[1\]\) == ARGV\[1\]/);
});

test('show unlock: reports a key that another request holds by now, and leaves it', async () => {
  assert.deepEqual(await unlockShow(fakeNet([':0\r\n'])), [{ monitored: true, stopped: false, released: false }]);
});

test('show unlock: after a failed monitoring step it still removes the key, and says the step failed', async () => {
  const net = fakeNet([':1\r\n']);
  const failed = [{ error: { message: 'connect ECONNREFUSED sonarr:8989' } }];
  assert.deepEqual(await unlockShow(net, failed), [{ monitored: false, stopped: false, released: true }]);
  assert.equal(net.commands.length, 1);
});

test('show unlock: a Valkey that does not answer properly does not stop the request', async () => {
  const [closed] = await unlockShow(fakeNet(['close']));
  assert.deepEqual(closed, {
    monitored: true,
    stopped: false,
    released: false,
    release_error: 'Valkey closed the connection before answering',
  });
  const [refused] = await unlockShow(fakeNet(['error']), [{ error: {} }]);
  assert.deepEqual(refused, { monitored: false, stopped: false, released: false, release_error: 'connection refused' });
  const [odd] = await unlockShow(fakeNet(['-ERR unknown command\r\n']));
  assert.equal(odd.monitored, true);
  assert.match(odd.release_error, /Unexpected answer from Valkey/);
});

test('show unlock: runs after the monitoring steps whether they worked or not', () => {
  const { connections } = require('../workflows/request.json');
  const targets = (name, output) => connections[name].main[output].map((to) => to.node);
  const between = [
    'Get the episodes again',
    'Check the episodes again',
    'Anything left to fetch?',
    'Monitor the show',
    'Monitor the episodes',
  ];
  for (const step of between) assert.deepEqual(targets(step, 1), ['Unlock the show']);
  assert.deepEqual(targets('Unlock the show', 0), ['Monitoring worked?']);
  assert.deepEqual(targets('Unlock the show', 1), ['Monitoring worked?']);
  assert.deepEqual(targets('Monitoring worked?', 0), ['Start the search']);
  assert.deepEqual(targets('Monitoring worked?', 1), ['Release the lock']);
});

test('show unlock: a request stopped by the check is passed on, and is not taken for finished monitoring', async () => {
  const [done] = await unlockShow(fakeNet([':1\r\n']), [{ recheck: 'done', reply: 'x' }]);
  assert.deepEqual(done, { monitored: false, stopped: true, released: true });
  const [failed] = await unlockShow(fakeNet([':1\r\n']), [{ recheck: 'fail', reply: 'y' }]);
  assert.deepEqual(failed, { monitored: false, stopped: true, released: true });
});
