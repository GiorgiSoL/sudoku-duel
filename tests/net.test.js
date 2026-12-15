import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createLink } from '../js/net.js';

class Emitter {
  constructor() { this.h = {}; }
  on(e, f) { (this.h[e] ||= []).push(f); }
  fire(e, ...a) { (this.h[e] || []).forEach((f) => f(...a)); }
}
class FakeConn extends Emitter {
  constructor() { super(); this.open = false; this.sent = []; this.closed = false; }
  send(d) { this.sent.push(d); }
  close() { this.closed = true; this.open = false; this.fire('close'); }
  doOpen() { this.open = true; this.fire('open'); }
}
function makeFakePeer() {
  const instances = [];
  class FakePeer extends Emitter {
    constructor(id) {
      super(); this.id = id; this.conns = []; this.destroyed = false;
      this.disconnected = false; this.reconnects = 0;
      instances.push(this);
    }
    connect(remote, opts) {
      const c = new FakeConn(); c.remote = remote; c.opts = opts; this.conns.push(c); return c;
    }
    reconnect() { this.reconnects++; }
    destroy() { this.destroyed = true; }
  }
  return { FakePeer, instances };
}
const collect = (link, ...events) => {
  const log = [];
  for (const e of events) link.on(e, (...a) => log.push([e, ...a]));
  return log;
};

test('host builds Peer with the match id and emits open', () => {
  const { FakePeer, instances } = makeFakePeer();
  const link = createLink({ Peer: FakePeer, role: 'host', code: 'KX7P' });
  assert.equal(instances[0].id, 'sudokuduel-kx7p');
  const log = collect(link, 'open');
  instances[0].fire('open', 'sudokuduel-kx7p');
  assert.deepEqual(log, [['open']]);
});

test('PeerJS errors map to friendly codes', () => {
  const { FakePeer, instances } = makeFakePeer();
  const link = createLink({ Peer: FakePeer, role: 'host', code: 'KX7P' });
  const log = collect(link, 'error');
  for (const type of ['unavailable-id', 'peer-unavailable', 'network', 'server-error',
    'socket-error', 'webrtc', 'browser-incompatible', 'weird']) instances[0].fire('error', { type });
  assert.deepEqual(log.map((l) => l[1]), ['code-taken', 'not-found', 'network', 'network',
    'network', 'network', 'unsupported', 'network']);
});

test('guest join timeout emits unreachable; success cancels it', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { FakePeer, instances } = makeFakePeer();
    const link = createLink({ Peer: FakePeer, role: 'guest', code: 'KX7P', joinTimeoutMs: 50 });
    const log = collect(link, 'error', 'open', 'connected');
    instances[0].fire('open', 'rnd');
    assert.equal(instances[0].conns[0].remote, 'sudokuduel-kx7p');
    assert.deepEqual(instances[0].conns[0].opts, { reliable: true });
    mock.timers.tick(50);
    assert.deepEqual(log, [['error', 'unreachable']]);

    const b = makeFakePeer();
    const l2 = createLink({ Peer: b.FakePeer, role: 'guest', code: 'KX7P', joinTimeoutMs: 50 });
    const log2 = collect(l2, 'error', 'open', 'connected');
    b.instances[0].fire('open', 'rnd');
    b.instances[0].conns[0].doOpen();
    mock.timers.tick(100);
    assert.deepEqual(log2, [['open'], ['connected']]);
  } finally { mock.timers.reset(); }
});

test('incoming data is parsed; garbage dropped; send writes JSON', () => {
  const { FakePeer, instances } = makeFakePeer();
  const link = createLink({ Peer: FakePeer, role: 'host', code: 'KX7P' });
  const log = collect(link, 'message', 'connected');
  const conn = new FakeConn();
  instances[0].fire('connection', conn);
  link.send({ type: 'hello', v: 1 }); // not open yet: no-op
  assert.deepEqual(conn.sent, []);
  conn.doOpen();
  conn.fire('data', '{"type":"rematch"}');
  conn.fire('data', 'garbage');
  assert.deepEqual(log, [['connected'], ['message', { type: 'rematch' }]]);
  link.send({ type: 'hello', v: 1 });
  assert.deepEqual(conn.sent, ['{"type":"hello","v":1}']);
  link.close();
});

test('host closes a second connection while one is open, accepts one after close', () => {
  const { FakePeer, instances } = makeFakePeer();
  const link = createLink({ Peer: FakePeer, role: 'host', code: 'KX7P' });
  const log = collect(link, 'connected', 'disconnected', 'message');
  const a = new FakeConn(); instances[0].fire('connection', a); a.doOpen();
  const b = new FakeConn(); instances[0].fire('connection', b);
  assert.equal(b.closed, true);
  assert.equal(a.closed, false);
  b.fire('data', '{"type":"rematch"}'); // stale conn ignored
  a.close();
  const c = new FakeConn(); instances[0].fire('connection', c); c.doOpen();
  assert.deepEqual(log.map((l) => l[0]), ['connected', 'disconnected', 'connected']);
  link.send({ type: 'hello', v: 1 });
  assert.equal(c.sent.length, 1);
  assert.equal(a.sent.length, 0);
  link.close();
});

test('guest retries every retryMs for retryWindowMs, swallows peer-unavailable, then stops', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { FakePeer, instances } = makeFakePeer();
    const link = createLink({ Peer: FakePeer, role: 'guest', code: 'KX7P' });
    const log = collect(link, 'error', 'disconnected', 'connected');
    const p = instances[0];
    p.fire('open', 'rnd');
    p.conns[0].doOpen();
    p.conns[0].close();
    assert.equal(log.at(-1)[0], 'disconnected');
    mock.timers.tick(3000);
    assert.equal(p.conns.length, 2);
    p.fire('error', { type: 'peer-unavailable' });
    mock.timers.tick(3000);
    assert.equal(p.conns.length, 3);
    assert.equal(log.filter((l) => l[0] === 'error').length, 0);
    p.conns[2].doOpen();
    assert.equal(log.at(-1)[0], 'connected');
    mock.timers.tick(30000);
    assert.equal(p.conns.length, 3); // retry stopped on success

    // window expiry
    p.conns[2].close();
    mock.timers.tick(20000);
    const n = p.conns.length;
    mock.timers.tick(30000);
    assert.equal(p.conns.length, n);
    assert.equal(log.filter((l) => l[0] === 'error').length, 0);
  } finally { mock.timers.reset(); }
});

test('signaling loss reconnects after a backoff, never stacked; close() cancels it', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { FakePeer, instances } = makeFakePeer();
    const link = createLink({ Peer: FakePeer, role: 'guest', code: 'KX7P' });
    const p = instances[0];
    p.fire('open', 'rnd');
    p.conns[0].doOpen();
    p.disconnected = true;
    p.fire('disconnected');
    p.fire('disconnected');
    assert.equal(p.reconnects, 0);
    mock.timers.tick(1499);
    assert.equal(p.reconnects, 0);
    mock.timers.tick(1);
    assert.equal(p.reconnects, 1);
    p.fire('disconnected'); // reconnect failed again: wait again
    mock.timers.tick(1000);
    link.close();
    assert.equal(p.destroyed, true);
    mock.timers.tick(60000);
    assert.equal(p.reconnects, 1);
    assert.equal(p.conns.length, 1);
  } finally { mock.timers.reset(); }
});

test('retry loop survives connect returning nothing or throwing', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { FakePeer, instances } = makeFakePeer();
    const link = createLink({ Peer: FakePeer, role: 'guest', code: 'KX7P' });
    const log = collect(link, 'connected', 'disconnected');
    const p = instances[0];
    p.fire('open', 'rnd');
    p.conns[0].doOpen();
    p.conns[0].close();
    const real = p.connect.bind(p);
    let calls = 0;
    p.connect = (...a) => {
      calls++;
      if (calls === 1) return undefined;
      if (calls === 2) throw new Error('boom');
      return real(...a);
    };
    mock.timers.tick(3000); // undefined
    mock.timers.tick(3000); // throws
    mock.timers.tick(3000); // real conn
    assert.equal(calls, 3);
    assert.equal(p.conns.length, 2);
    p.conns[1].doOpen();
    assert.deepEqual(log.map((l) => l[0]), ['connected', 'disconnected', 'connected']);
    link.close();
  } finally { mock.timers.reset(); }
});

test('repeated peer open (after reconnect) does not disturb a live connection', () => {
  const g = makeFakePeer();
  const guest = createLink({ Peer: g.FakePeer, role: 'guest', code: 'KX7P' });
  const glog = collect(guest, 'open', 'connected', 'disconnected', 'error');
  const gp = g.instances[0];
  gp.fire('open', 'rnd');
  gp.conns[0].doOpen();
  gp.fire('open', 'rnd');
  assert.equal(gp.conns.length, 1);
  assert.equal(gp.conns[0].closed, false);
  assert.deepEqual(glog.map((l) => l[0]), ['open', 'connected']);
  guest.send({ type: 'hello', v: 1 });
  assert.equal(gp.conns[0].sent.length, 1);

  const h = makeFakePeer();
  const host = createLink({ Peer: h.FakePeer, role: 'host', code: 'KX7P' });
  const hlog = collect(host, 'open');
  h.instances[0].fire('open', 'x');
  h.instances[0].fire('open', 'x');
  assert.equal(hlog.length, 1);
  guest.close();
  host.close();
});

test('peer-unavailable before connecting emits not-found exactly once', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { FakePeer, instances } = makeFakePeer();
    const link = createLink({ Peer: FakePeer, role: 'guest', code: 'KX7P', joinTimeoutMs: 50 });
    const log = collect(link, 'error', 'disconnected');
    instances[0].fire('open', 'rnd');
    instances[0].fire('error', { type: 'peer-unavailable' });
    mock.timers.tick(200);
    assert.deepEqual(log, [['error', 'not-found']]);
  } finally { mock.timers.reset(); }
});

const PING = '{"type":"ping"}';
const withClock = (fn) => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  try { fn(); } finally { mock.timers.reset(); }
};
function openHost() {
  const { FakePeer, instances } = makeFakePeer();
  const link = createLink({ Peer: FakePeer, role: 'host', code: 'KX7P', pingMs: 2000, deadMs: 6000 });
  const log = collect(link, 'connected', 'disconnected', 'message');
  const conn = new FakeConn();
  instances[0].fire('connection', conn);
  conn.doOpen();
  return { link, log, conn, peer: instances[0] };
}

test('open connection sends a ping every pingMs', () => withClock(() => {
  const { link, conn } = openHost();
  assert.deepEqual(conn.sent, []);
  mock.timers.tick(2000);
  assert.deepEqual(conn.sent, [PING]);
  mock.timers.tick(2000);
  assert.deepEqual(conn.sent, [PING, PING]);
  link.close();
}));

test('silence for deadMs closes the conn and emits one disconnected', () => withClock(() => {
  const { link, log, conn } = openHost();
  mock.timers.tick(6000);
  assert.equal(log.filter((l) => l[0] === 'disconnected').length, 0);
  mock.timers.tick(1);
  assert.equal(conn.closed, true);
  mock.timers.tick(20000);
  assert.deepEqual(log.map((l) => l[0]), ['connected', 'disconnected']);
  link.close();
}));

test('regular data keeps the connection alive', () => withClock(() => {
  const { link, log, conn } = openHost();
  for (let i = 0; i < 20; i++) {
    mock.timers.tick(2000);
    conn.fire('data', i % 2 ? PING : '{"type":"rematch"}');
  }
  assert.equal(conn.closed, false);
  assert.equal(log.filter((l) => l[0] === 'disconnected').length, 0);
  link.close();
}));

test('pings are consumed, not surfaced as messages', () => withClock(() => {
  const { link, log, conn } = openHost();
  conn.fire('data', PING);
  conn.fire('data', '{"type":"rematch"}');
  assert.deepEqual(log.filter((l) => l[0] === 'message'), [['message', { type: 'rematch' }]]);
  link.close();
}));

test('host replaces a stale open conn with a newcomer', () => withClock(() => {
  const { link, log, conn, peer } = openHost();
  // Stale but not yet swept by the heartbeat (the conn still reports open).
  mock.timers.setTime(6500);
  const b = new FakeConn();
  peer.fire('connection', b);
  assert.equal(b.closed, false);
  assert.equal(conn.closed, true);
  b.doOpen();
  b.fire('data', '{"type":"rematch"}');
  conn.fire('data', '{"type":"hello","v":1}'); // old conn ignored
  assert.deepEqual(log.map((l) => l[0]), ['connected', 'disconnected', 'connected', 'message']);
  link.send({ type: 'rematch' });
  assert.deepEqual(b.sent, ['{"type":"rematch"}']);
  link.close();
}));

test('guest declares a silent conn dead and starts retrying', () => withClock(() => {
  const { FakePeer, instances } = makeFakePeer();
  const link = createLink({ Peer: FakePeer, role: 'guest', code: 'KX7P' });
  const log = collect(link, 'connected', 'disconnected');
  const p = instances[0];
  p.fire('open', 'rnd');
  p.conns[0].doOpen();
  mock.timers.tick(8000);
  assert.deepEqual(log.map((l) => l[0]), ['connected', 'disconnected']);
  mock.timers.tick(3000);
  assert.equal(p.conns.length, 2);
  link.close();
}));
