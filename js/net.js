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

  function stopRetry() {
    retrying = false;
    clearTimeout(retryTimer);
    clearTimeout(retryStopTimer);
    retryTimer = retryStopTimer = null;
  }

  function attach(c) {
    conn = c;
    const live = () => conn === c && !closed;
    const onOpen = () => {
      if (!live()) return;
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
      const msg = parseMessage(data);
      if (msg) emit('message', msg);
    });
    c.on('close', () => {
      if (!live()) return;
      const wasOpen = everConnected;
      emit('disconnected');
      if (!isHost && wasOpen) startRetry();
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

  function startRetry() {
    if (retrying) return;
    retrying = true;
    retryStopTimer = setTimeout(stopRetry, retryWindowMs);
    const tick = () => {
      if (!retrying || closed) return;
      if (peer.disconnected && !peer.destroyed) peer.reconnect();
      abandonPending();
      attach(peer.connect(remoteId, { reliable: true }));
      retryTimer = setTimeout(tick, retryMs);
    };
    retryTimer = setTimeout(tick, retryMs);
  }

  let registered = false;
  peer.on('open', () => {
    if (closed) return;
    // PeerJS re-emits 'open' after peer.reconnect(); only the first one is a registration.
    if (registered) {
      if (!isHost && !retrying && (!conn || !conn.open)) attach(peer.connect(remoteId, { reliable: true }));
      return;
    }
    registered = true;
    if (isHost) {
      emit('open');
    } else {
      attach(peer.connect(remoteId, { reliable: true }));
      joinTimer = setTimeout(() => {
        joinTimer = null;
        if (!closed && !everConnected) emit('error', 'not-found');
      }, joinTimeoutMs);
    }
  });

  peer.on('connection', (c) => {
    if (closed || !isHost) return;
    if (conn && conn.open) {
      c.close();
      return;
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

  peer.on('disconnected', () => {
    if (!closed && !peer.destroyed) peer.reconnect();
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
      peer.destroy();
    },
  };
}
