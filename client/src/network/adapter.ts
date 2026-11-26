/** STUDENT-EDITABLE: WebSocket is an example, not a mandated solution.
 * You may implement polling, long polling, or another transport here while
 * preserving the public ClientTransport interface in main.ts.
 */
import type { Action, ConnectionOptions, MoveEntry, NetworkHooks, Welcome, Snapshot } from '../core/contracts';
import { decodeServerMessage, encodeInput, reconstructSnapshot } from './protocol';

const SESSION_STORAGE_KEY = 'tag_lagged_session_id';
const PROFILE_STORAGE_KEY = 'tag_lagged_profile_meta';

export type StoredProfileMeta = {
  name: string;
  room: string;
  active: boolean;
};

export function getOrCreateSessionId(): string {
  try {
    const existing = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,64}$/.test(existing)) {
      return existing;
    }
    const bytes = new Uint8Array(12);
    if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
      window.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i++) {
        bytes[i] = Math.floor(Math.random() * 256);
      }
    }
    const token = 'sess_' + Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    window.localStorage.setItem(SESSION_STORAGE_KEY, token);
    return token;
  } catch {
    return 'sess_' + Math.random().toString(36).slice(2, 14) + Date.now().toString(36);
  }
}

export function saveProfileMeta(meta: StoredProfileMeta): void {
  try {
    window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(meta));
  } catch {}
}

export function loadProfileMeta(): StoredProfileMeta | null {
  try {
    const raw = window.localStorage.getItem(PROFILE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (typeof parsed.name === 'string' && typeof parsed.room === 'string') {
      return {
        name: parsed.name,
        room: parsed.room,
        active: Boolean(parsed.active),
      };
    }
    return null;
  } catch {
    return null;
  }
}


export class MoveList {
  private moves: MoveEntry[] = [];
  private lastMoveTime = 0;

  addMove(action: Action, timestamp: number): MoveEntry {
    const deltaTime = this.lastMoveTime > 0
      ? Math.min(0.25, Math.max(0.01, (timestamp - this.lastMoveTime) / 1000))
      : 0.1;
    this.lastMoveTime = timestamp;
    const entry: MoveEntry = {
      seq: action.seq,
      dx: action.dx,
      dy: action.dy,
      cloak: action.cloak,
      timestamp,
      deltaTime,
    };
    this.moves.push(entry);
    if (this.moves.length > 64) {
      this.moves.splice(0, this.moves.length - 64);
    }
    return entry;
  }

  removeProcessedMoves(lastProcessedSeq: number): void {
    while (this.moves.length > 0 && this.moves[0].seq <= lastProcessedSeq) {
      this.moves.shift();
    }
  }

  getRecentMoves(maxCount = 3): Array<{ seq: number; dx: number; dy: number; cloak: boolean }> {
    return this.moves.slice(-maxCount).map(m => ({
      seq: m.seq,
      dx: m.dx,
      dy: m.dy,
      cloak: m.cloak,
    }));
  }

  getUnacknowledgedMoves(): readonly MoveEntry[] {
    return this.moves;
  }

  clear(): void {
    this.moves = [];
    this.lastMoveTime = 0;
  }
}

export class ClientTransport {
  private socket: WebSocket | null = null;
  private probe: number | undefined;
  private hooks: NetworkHooks;
  private sessionId: string;
  private ownPlayerId = '';
  private smoothedRtt = 0;
  public readonly moveList = new MoveList();

  constructor(hooks: NetworkHooks) {
    this.hooks = hooks;
    this.sessionId = getOrCreateSessionId();
  }

  getSessionId(): string {
    return this.sessionId;
  }

  connect({ name, room, session_id, skin }: ConnectionOptions): void {
    this.disconnect(false);
    this.moveList.clear();
    const activeSessionId = session_id ?? this.sessionId;
    saveProfileMeta({ name, room, active: true });
    const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${scheme}//${location.host}/ws`;
    const socket = new WebSocket(url);
    this.socket = socket;
    this.hooks.onStatus('Connecting...');
    socket.onopen = () => {
      socket.send(JSON.stringify({
        type: 'join',
        name,
        room,
        session_id: activeSessionId,
        skin: skin ?? 1
      }));
      this.hooks.onStatus('Connected');
      this.probe = window.setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: 'ping', nonce: Math.round(performance.now()) }));
        }
      }, 2000);
    };
    socket.onmessage = (event: MessageEvent<string>) => {
      const msg = decodeServerMessage(event.data);
      if (!msg) return;
      if (msg.type === 'welcome') {
        this.ownPlayerId = msg.id;
        this.moveList.clear();
        this.hooks.onWelcome(msg);
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: 'ping', nonce: Math.round(performance.now()) }));
        }
      }
      if (msg.type === 'snapshot') {
        if (this.ownPlayerId) {
          const me = msg.players.find(p => p.id === this.ownPlayerId);
          if (me && typeof me.seq === 'number' && me.seq >= 0) {
            this.moveList.removeProcessedMoves(me.seq);
          }
        }
        this.hooks.onSnapshot(msg);
      }
      if (msg.type === 'pong') {
        const sampleRtt = Math.max(0, performance.now() - msg.nonce);
        this.smoothedRtt = this.smoothedRtt > 0
          ? (sampleRtt < this.smoothedRtt
              ? this.smoothedRtt * 0.4 + sampleRtt * 0.6
              : this.smoothedRtt * 0.7 + sampleRtt * 0.3)
          : sampleRtt;
        this.hooks.onPong(this.smoothedRtt);
      }
      if (msg.type === 'error') {
        this.hooks.onStatus(`Server error: ${msg.message}`);
      }
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.clearProbe();
      this.hooks.onStatus('Disconnected. Click Join to reconnect.');
    };
    socket.onerror = () => this.hooks.onStatus('Connection error');
  }

  sendInput(action: Action): void {
    const now = Math.round(performance.now() * 100) / 100;
    this.moveList.addMove(action, now);
    if (this.socket?.readyState === WebSocket.OPEN) {
      const enrichedAction: Action = {
        ...action,
        client_ts: now,
        moves: this.moveList.getRecentMoves(3),
      };
      this.socket.send(encodeInput(enrichedAction));
    }
  }

  rejoin(): void {
    this.moveList.clear();
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify({ type: 'rejoin' }));
    }
  }

  disconnect(sendExplicitLeave = true): void {
    this.clearProbe();
    this.moveList.clear();
    const previous = this.socket;
    this.socket = null;
    if (!previous) return;
    previous.onmessage = null;
    previous.onerror = null;
    previous.onclose = null;
    if (sendExplicitLeave) {
      const meta = loadProfileMeta();
      if (meta) {
        saveProfileMeta({ ...meta, active: false });
      }
      if (previous.readyState === WebSocket.OPEN) {
        try {
          previous.send(JSON.stringify({ type: 'leave' }));
        } catch {}
      }
    }
    if (previous.readyState === WebSocket.CONNECTING) {
      previous.onopen = () => {
        try {
          previous.close(1000);
        } catch {}
      };
    } else if (previous.readyState === WebSocket.OPEN) {
      try {
        previous.close(1000);
      } catch {}
    }
  }

  private clearProbe(): void {
    if (this.probe !== undefined) window.clearInterval(this.probe);
    this.probe = undefined;
  }
}


/** Network adapter for browser scenario players.
 * Unlike the /sim/ws control channel, this uses the real gameplay endpoint.
 * Teams changing transport must adapt this as well as ClientTransport.
 */
export type ScenarioAction = {
  tick: number; op: 'join'|'leave'|'rejoin'|'input'; player: string;
  name?: string; seq?: number; dx?: number; dy?: number; cloak?: boolean;
};
export class ScenarioDataTransport {
  private socket: WebSocket | null = null;
  private opening: Promise<void> | null = null;
  private awaiting = new Map<string, {resolve: () => void; reject: (reason: Error) => void}>();
  private queue: Promise<void> = Promise.resolve();
  constructor(private hooks: {
    onWelcome: (message: Welcome) => void;
    onSnapshot: (message: Snapshot) => void;
    onError: (message: string) => void;
  }) {}

  private ensureSocket(): Promise<void> {
    if (this.socket?.readyState === WebSocket.OPEN) return Promise.resolve();
    if (this.opening) return this.opening;
    const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(scheme + '//' + location.host + '/ws');
    this.socket = ws;
    this.opening = new Promise<void>((resolve, reject) => {
      const fail = () => reject(new Error('Gameplay network connection failed'));
      ws.addEventListener('open', () => resolve(), {once: true});
      ws.addEventListener('error', fail, {once: true});
    }).finally(() => { this.opening = null; });
    ws.addEventListener('message', (event: MessageEvent<string>) => {
      try {
        const message = JSON.parse(event.data) as Record<string, unknown>;
        if (message.type === 'welcome') this.hooks.onWelcome(message as unknown as Welcome);
        else if (message.type === 'snapshot') this.hooks.onSnapshot(reconstructSnapshot(message));
        else if (message.type === 'sim_game_ack') {
          const key = String(message.tick) + ':' + String(message.index);
          const pending = this.awaiting.get(key);
          if (pending) { this.awaiting.delete(key); pending.resolve(); }
        } else if (message.type === 'error') {
          const err = new Error(String(message.message));
          this.hooks.onError(err.message);
          for (const [, pending] of this.awaiting) pending.reject(err);
          this.awaiting.clear();
        }
      } catch (err) { this.hooks.onError(String(err)); }
    });
    ws.addEventListener('close', () => {
      this.socket = null;
      for (const [, pending] of this.awaiting) pending.reject(new Error('Gameplay socket closed'));
      this.awaiting.clear();
    });
    return this.opening;
  }

  private async execute(runId: string, actor: string, room: string,
                        tick: number, actions: ScenarioAction[]): Promise<void> {
    if (!actions.length) return;
    await this.ensureSocket();
    for (const [index, action] of actions.entries()) {
      if (!this.socket || this.socket.readyState !== WebSocket.OPEN)
        throw new Error('Gameplay transport is disconnected');
      const key = String(tick) + ':' + String(index);
      const payload: Record<string, unknown> = {
        type: action.op, sim_run: runId, sim_actor: actor,
        sim_tick: tick, sim_index: index,
      };
      if (action.op === 'join') {
        payload.name = action.name ?? actor;
        payload.room = room;
      } else if (action.op === 'input') {
        payload.seq = action.seq; payload.dx = action.dx; payload.dy = action.dy;
        payload.cloak = action.cloak ?? false;
      }
      await new Promise<void>((resolve, reject) => {
        const timeout = window.setTimeout(() => {
          this.awaiting.delete(key); reject(new Error('Game action ACK timed out at tick ' + tick));
        }, 7000);
        this.awaiting.set(key, {
          resolve: () => { window.clearTimeout(timeout); resolve(); },
          reject: (error) => { window.clearTimeout(timeout); reject(error); },
        });
        this.socket!.send(JSON.stringify(payload));
      });
    }
  }

  sendBatch(runId: string, actor: string, room: string,
            tick: number, actions: ScenarioAction[]): Promise<void> {
    const current = this.queue.then(() => this.execute(runId, actor, room, tick, actions));
    this.queue = current.catch(() => undefined);
    return current;
  }

  close(): void {
    const prev = this.socket;
    this.socket = null;
    if (!prev) return;
    if (prev.readyState === WebSocket.CONNECTING) {
      prev.addEventListener('open', () => {
        try { prev.close(1000); } catch {}
      }, { once: true });
    } else if (prev.readyState === WebSocket.OPEN) {
      try { prev.close(1000); } catch {}
    }
  }
}
