'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { runNode } = require('./helpers');

const REQUEST = 'request/lock-the-request.js';
const SHOW = 'request/lock-the-show.js';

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
    input: [{ app: 'Radarr', name: 'Heat (1995)', lock_key: 'couchcall:req:movie:949', body: {} }],
    nodes: { Settings: SETTINGS },
    modules: { net },
  });

test('request lock: taken when Valkey creates the key', async () => {
  const net = fakeNet(['+OK\r\n']);
  const [out] = await lockRequest(net);
  assert.deepEqual(out, { acquired: true, app: 'Radarr', name: 'Heat (1995)', lock_key: 'couchcall:req:movie:949' });
  assert.deepEqual(net.connections, [{ host: 'valkey', port: 6379 }]);
  // One command that creates the key only if it is absent, with its expiry.
  assert.deepEqual(net.commands, ['*6\r\n$3\r\nSET\r\n$23\r\ncouchcall:req:movie:949\r\n$1\r\n1\r\n$2\r\nNX\r\n$2\r\nEX\r\n$4\r\n3600\r\n']);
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

test('show lock: passes its item on once the key is created', async () => {
  const net = fakeNet(['+OK\r\n']);
  assert.deepEqual(await lockShow(net), [{ acquired: true, app: 'Sonarr' }]);
  assert.deepEqual(net.commands, ['*6\r\n$3\r\nSET\r\n$16\r\ncouchcall:show:7\r\n$1\r\n1\r\n$2\r\nNX\r\n$2\r\nEX\r\n$2\r\n20\r\n']);
});

test('show lock: tries again while another request holds the key', async () => {
  const net = fakeNet(['$-1\r\n', '_\r\n', '+OK\r\n']);
  assert.deepEqual(await lockShow(net), [{ acquired: true, app: 'Sonarr' }]);
  assert.equal(net.connections.length, 3);
});

test('show lock: fails when Valkey does not answer properly', async () => {
  await assert.rejects(lockShow(fakeNet(['close'])), /closed the connection before answering/);
  await assert.rejects(lockShow(fakeNet(['-ERR\r\n'])), /Unexpected answer from Valkey/);
});
