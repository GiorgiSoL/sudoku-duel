// PeerJS link wrapper. The app passes window.Peer in; this module never reads globals.
import { peerId, parseMessage } from './match.js';

const ERROR_CODES = {
  'unavailable-id': 'code-taken',
  'peer-unavailable': 'not-found',
  'browser-incompatible': 'unsupported',
};

export function friendlyError(err) {
  return ERROR_CODES[err && err.type] || 'network';
}

export function createLink({
  Peer, role, code,
  joinTimeoutMs = 10000, retryMs = 3000, retryWindowMs = 20000,
  pingMs = 2000, deadMs = 6000, reconnectDelayMs = 1500,
}) {
  const handlers = {};
  const emit = (event, ...args) => {
    for (const fn of handlers[event] || []) fn(...args);
  };

  const isHost = role === 'host';
  const remoteId = peerId(code);
  const peer = isHost ? new Peer(remoteId) : new Peer();

  let conn = null;
  let closed = false;
  let everConnected = false; // guest: has the first connection succeeded?
  let retrying = false;
  let joinTimer = null;
  let retryTimer = null;
  let retryStopTimer = null;
  let pingTimer = null;
  let reconnectTimer = null;
  let lastHeard = 0; // Date.now() of the last data on the current conn
  const ended = new WeakSet(); // conns already reported as disconnected

  function stopRetry() {
    retrying = false;
    clearTimeout(retryTimer);
    clearTimeout(retryStopTimer);
    retryTimer = retryStopTimer = null;
  }

  function stopPing() {
    clearTimeout(pingTimer);
    pingTimer = null;
  }

  const isStale = () => Date.now() - lastHeard > deadMs;

  // Report a lost conn once, then (guest) start retrying.
  function drop(c) {
    if (ended.has(c)) return;
    ended.add(c);
    stopPing();
    emit('disconnected');
    if (!isHost && everConnected) startRetry();
  }

  // Heartbeat: ping every pingMs while open; silence for deadMs means the
  // conn is dead. Wakes at the next ping or the dead deadline, whichever is first.
  function schedulePing(c, nextPingAt) {
    stopPing();
    const wakeAt = Math.min(nextPingAt, lastHeard + deadMs + 1);
    pingTimer = setTimeout(() => {
      pingTimer = null;
      if (conn !== c || closed || ended.has(c)) return;
      if (isStale()) {
        drop(c);
        c.close();
        return;
      }
      let next = nextPingAt;
      if (Date.now() >= next) {
        if (c.open) c.send(JSON.stringify({ type: 'ping' }));
        next += pingMs;
      }
      schedulePing(c, next);
    }, Math.max(0, wakeAt - Date.now()));
  }

  function attach(c) {
    conn = c;
    const live = () => conn === c && !closed;
    const onOpen = () => {
      if (!live()) return;
      lastHeard = Date.now();
      schedulePing(c, lastHeard + pingMs);
      clearTimeout(joinTimer);
      joinTimer = null;
      stopRetry();
      const first = !everConnected;
      everConnected = true;
      if (!isHost && first) emit('open');
      emit('connected');
    };
    c.on('open', onOpen);
    c.on('data', (data) => {
      if (!live()) return;
      lastHeard = Date.now();
      const msg = parseMessage(data);
      if (msg && msg.type !== 'ping') emit('message', msg);
    });
    c.on('close', () => {
      if (live()) drop(c);
    });
    c.on('error', (err) => {
      if (live()) emit('error', friendlyError(err));
    });
    if (c.open) onOpen();
  }

  // Drop a not-yet-open conn without letting its close event reach the app.
  function abandonPending() {
    if (conn && !conn.open) {
      const c = conn;
      conn = null;
      c.close();
    }
  }

  // PeerJS returns nothing from connect() while its signaling link is down.
  function connectToHost() {
    const c = peer.connect(remoteId, { reliable: true });
    if (c) attach(c);
  }

  function startRetry() {
    if (retrying) return;
    retrying = true;
    retryStopTimer = setTimeout(stopRetry, retryWindowMs);
    const tick = () => {
      if (!retrying || closed) return;
      retryTimer = setTimeout(tick, retryMs); // first, so a failed attempt can't end the loop
      try {
        if (peer.disconnected && !peer.destroyed) peer.reconnect();
        abandonPending();
        connectToHost();
      } catch {
        // try again on the next tick
      }
    };
    retryTimer = setTimeout(tick, retryMs);
  }

  let registered = false;
  peer.on('open', () => {
    if (closed) return;
    // PeerJS re-emits 'open' after peer.reconnect(); only the first one is a registration.
    if (registered) {
      if (!isHost && !retrying && (!conn || !conn.open)) connectToHost();
      return;
    }
    registered = true;
    if (isHost) {
      emit('open');
    } else {
      connectToHost();
      // A code that doesn't exist fails fast with peer-unavailable, so running
      // out of time means the host exists but the direct connection failed.
      joinTimer = setTimeout(() => {
        joinTimer = null;
        if (!closed && !everConnected) emit('error', 'unreachable');
      }, joinTimeoutMs);
    }
  });

  peer.on('connection', (c) => {
    if (closed || !isHost) return;
    if (conn && conn.open) {
      if (!isStale()) {
        c.close();
        return;
      }
      // The old conn went silent but hasn't been swept yet: replace it.
      const old = conn;
      drop(old);
      old.close();
    }
    attach(c);
  });

  peer.on('error', (err) => {
    if (closed) return;
    // While retrying after a drop, "peer not found" just means keep trying.
    if (!isHost && retrying && err && err.type === 'peer-unavailable') return;
    if (!isHost && !everConnected) {
      // Join phase failed: report once, cancel the timeout, drop the pending conn.
      clearTimeout(joinTimer);
      joinTimer = null;
      abandonPending();
    }
    emit('error', friendlyError(err));
  });

  // Signaling link lost: reconnect after a pause so an offline device doesn't spin.
  peer.on('disconnected', () => {
    if (closed || peer.destroyed || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (closed || peer.destroyed || !peer.disconnected) return;
      try { peer.reconnect(); } catch { /* the next 'disconnected' tries again */ }
    }, reconnectDelayMs);
  });

  return {
    on(event, fn) {
      (handlers[event] ||= []).push(fn);
    },
    send(msg) {
      if (conn && conn.open) conn.send(JSON.stringify(msg));
    },
    close() {
      closed = true;
      clearTimeout(joinTimer);
      stopRetry();
      stopPing();
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
      peer.destroy();
    },
  };
}
