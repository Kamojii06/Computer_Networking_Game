/** STUDENT-EDITABLE application entrypoint. Preserve game behavior. */
import type { Snapshot, Welcome } from './core/contracts';
import { ClientTransport, loadProfileMeta } from './network/adapter';
import { GameUI } from './ui/game';
import { BrowserSimulator } from './ui/simulator';
import './ui/style.css';

const MOVE_SPEED = 170.0;
const MIN_MOVE_SPEED = 65.0;
const SPEED_SCALE = 0.09;
const INTERPOLATION_OFFSET_MS = 125.0;
const MAX_DEAD_RECKONING_MS = 100.0;

function speedFor(credits: number): number {
  return Math.max(MIN_MOVE_SPEED, MOVE_SPEED / (1.0 + SPEED_SCALE * Math.sqrt(Math.max(0, credits))));
}

function clamp(val: number, minVal: number, maxVal: number): number {
  return Math.max(minVal, Math.min(maxVal, val));
}

type TimedPose = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  time: number;
};

type RemoteTrack = {
  history: TimedPose[];
  renderX: number;
  renderY: number;
  lastFrameAt: number;
};

type LocalTrack = {
  renderX: number;
  renderY: number;
  serverX: number;
  serverY: number;
  serverSeq: number;
  lastFrameAt: number;
  initialized: boolean;
};

const mount = document.getElementById('app')!;
const ui = new GameUI(mount);
new BrowserSimulator(ui, mount);
let playerId = '';
let seq = 0;
let lastDirectionChangeSeq = 0;
let currentRttMs = 20;
let connected = false;
let mostRecentTick = -1;
let worldWidth = 960;
let worldHeight = 600;
let activeSnapshot: Snapshot | null = null;
const remoteTracks = new Map<string, RemoteTrack>();
const localTrack: LocalTrack = {
  renderX: 0,
  renderY: 0,
  serverX: 0,
  serverY: 0,
  serverSeq: -1,
  lastFrameAt: performance.now(),
  initialized: false,
};

const activeKeys = new Set<string>();
let lastSentAt = 0;
let lastSentDx = 0;
let lastSentDy = 0;

function readLiveDirection(): { dx: number; dy: number } {
  const on = (...names: string[]) => names.some(n => activeKeys.has(n));
  const dx = Number(on('d', 'arrowright')) - Number(on('a', 'arrowleft'));
  const dy = Number(on('s', 'arrowdown')) - Number(on('w', 'arrowup'));
  return { dx: dx !== 0 ? dx : 0, dy: dx !== 0 ? 0 : dy };
}

function flushInputIfNeeded(force = false): void {
  if (!connected) return;
  const now = performance.now();
  const { dx, dy, cloak } = ui.readInput();
  const dirChanged = dx !== lastSentDx || dy !== lastSentDy;
  const isMoving = dx !== 0 || dy !== 0;
  if (!force && !dirChanged && !cloak && (!isMoving || now - lastSentAt < 200)) {
    return;
  }
  const nextSeq = ++seq;
  if (dirChanged) {
    lastDirectionChangeSeq = nextSeq;
  }
  lastSentAt = now;
  lastSentDx = dx;
  lastSentDy = dy;
  network.sendInput({ seq: nextSeq, dx, dy, cloak });
}

document.addEventListener('keydown', e => {
  if (e.target instanceof HTMLInputElement) return;
  const k = e.key.toLowerCase();
  if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) {
    activeKeys.add(k);
    flushInputIfNeeded(k === ' ');
  }
});
document.addEventListener('keyup', e => {
  const k = e.key.toLowerCase();
  if (activeKeys.delete(k)) {
    flushInputIfNeeded(false);
  }
});
window.addEventListener('blur', () => {
  if (activeKeys.size > 0) {
    activeKeys.clear();
    flushInputIfNeeded(true);
  }
});

const savedProfile = loadProfileMeta();
if (savedProfile) {
  const nameInput = (document.getElementById('setup-player-name') || document.getElementById('player-name')) as HTMLInputElement | null;
  const roomInput = (document.getElementById('setup-room-name') || document.getElementById('room-name')) as HTMLInputElement | null;
  if (nameInput && savedProfile.name) nameInput.value = savedProfile.name;
  if (roomInput && savedProfile.room) roomInput.value = savedProfile.room;
}
try {
  const savedSkin = Number(localStorage.getItem('tag_lagged_saved_skin'));
  if (savedSkin) ui.setSkin(savedSkin);
} catch {}

type PlayerStats = { exp: number; totalKills: number; totalCloaks: number; maxCredits: number };
function updatePlayerStats(updater: (s: PlayerStats) => void): void {
  try {
    const raw = localStorage.getItem('tag_lagged_player_stats');
    const stats: PlayerStats = raw ? JSON.parse(raw) : { exp: 0, totalKills: 0, totalCloaks: 0, maxCredits: 0 };
    updater(stats);
    localStorage.setItem('tag_lagged_player_stats', JSON.stringify(stats));
  } catch {}
}
let prevPhase = 'waiting';
let roundCreditsCollected = 0;
const roundVictims = new Set<string>();
const processedEventIds = new Set<number>();

const network = new ClientTransport({
  onWelcome(message: Welcome) {
    playerId = message.id;
    if (!message.resumed) {
      seq = 0;
      lastDirectionChangeSeq = 0;
    }
    lastSentDx = 0;
    lastSentDy = 0;
    lastSentAt = 0;
    mostRecentTick = -1;
    connected = true;
    worldWidth = message.width;
    worldHeight = message.height;
    activeSnapshot = null;
    remoteTracks.clear();
    localTrack.initialized = false;
    ui.setWorldSize(message.width, message.height);
    ui.setPlayerId(playerId);
    ui.setRoom(message.room);
  },
  onSnapshot(snapshot: Snapshot) {
    if (snapshot.tick < mostRecentTick) return;
    mostRecentTick = snapshot.tick;
    const now = performance.now();
    const seenRemoteIds = new Set<string>();

    for (const player of snapshot.players) {
      if (player.id === playerId) {
        const ackSeq = typeof player.seq === 'number' ? player.seq : -1;
        if (ackSeq > seq) {
          seq = ackSeq;
        }
        localTrack.serverX = player.x;
        localTrack.serverY = player.y;
        localTrack.serverSeq = ackSeq;

        if (!localTrack.initialized || !player.alive || snapshot.phase !== 'running') {
          localTrack.renderX = player.x;
          localTrack.renderY = player.y;
          localTrack.lastFrameAt = now;
          localTrack.initialized = true;
        } else {
          const distError = Math.hypot(player.x - localTrack.renderX, player.y - localTrack.renderY);
          if (distError > 140) {
            localTrack.renderX = player.x;
            localTrack.renderY = player.y;
          }
        }
        player.x = localTrack.renderX;
        player.y = localTrack.renderY;
      } else {
        seenRemoteIds.add(player.id);
        const speed = speedFor(player.credits);
        const vx = (player.dx ?? 0) * speed;
        const vy = (player.dy ?? 0) * speed;
        const pose: TimedPose = { x: player.x, y: player.y, vx, vy, time: now };
        let track = remoteTracks.get(player.id);

        if (!track || !player.alive) {
          track = {
            history: [pose],
            renderX: player.x,
            renderY: player.y,
            lastFrameAt: now,
          };
          remoteTracks.set(player.id, track);
        } else {
          const prev = track.history[track.history.length - 1];
          if (prev && Math.hypot(player.x - prev.x, player.y - prev.y) > 160) {
            track.history = [pose];
            track.renderX = player.x;
            track.renderY = player.y;
          } else {
            track.history.push(pose);
            if (track.history.length > 6) {
              track.history.shift();
            }
          }
        }
        player.x = track.renderX;
        player.y = track.renderY;
      }
    }

    for (const id of Array.from(remoteTracks.keys())) {
      if (!seenRemoteIds.has(id)) remoteTracks.delete(id);
    }

    activeSnapshot = snapshot;
    const me = snapshot.players.find(p => p.id === playerId);
    if (me && me.alive && snapshot.phase === 'running') {
      updatePlayerStats(s => { if (me.credits > s.maxCredits) s.maxCredits = me.credits; });
    }

    for (const ev of snapshot.events) {
      if (processedEventIds.has(ev.id)) continue;
      processedEventIds.add(ev.id);
      if (ev.actor === playerId) {
        if (ev.type === 'cloak') updatePlayerStats(s => { s.totalCloaks += 1; });
        else if (ev.type === 'collect' && typeof ev.value === 'number') roundCreditsCollected += ev.value;
        else if (ev.type === 'kill' && ev.target) {
          roundVictims.add(ev.target);
          updatePlayerStats(s => { s.totalKills += 1; });
        }
      }
    }

    if (snapshot.phase === 'finished' && prevPhase === 'running') {
      const kills = roundVictims.size;
      const isWinner = snapshot.winner === playerId;
      const activeCount = snapshot.players.length;
      if (roundCreditsCollected >= 5 || kills > 0) {
        const roundExp = Math.round(
          0.5 * Math.min(roundCreditsCollected, 60) +
          8 * Math.min(kills, 5) +
          (isWinner ? 10 * Math.min(activeCount - 1, 9) : 0)
        );
        updatePlayerStats(s => { s.exp += roundExp; });
      }
      roundCreditsCollected = 0;
      roundVictims.clear();
    }
    prevPhase = snapshot.phase;
    ui.update(snapshot);
  },
  onPong(rttMs) {
    currentRttMs = rttMs;
    ui.setRtt(rttMs);
  },
  onStatus(status) {
    if (status.startsWith('Disconnected') || status === 'Connection error') {
      connected = false;
      activeSnapshot = null;
      localTrack.initialized = false;
      remoteTracks.clear();
    }
    ui.setStatus(status);
  },
});

ui.onJoin((name, room, skin) => {
  connected = false;
  try { localStorage.setItem('tag_lagged_saved_skin', String(skin)); } catch {}
  network.connect({ name, room, skin });
});
ui.onLeave(() => {
  network.disconnect(true);
  connected = false;
  activeSnapshot = null;
  localTrack.initialized = false;
  remoteTracks.clear();
  ui.setStatus('Left game');
});
ui.onRejoin(() => {
  seq = 0;
  lastDirectionChangeSeq = 0;
  localTrack.initialized = false;
  network.rejoin();
});

function animateNetworkEntities(): void {
  const now = performance.now();
  if (connected && activeSnapshot && activeSnapshot.phase === 'running') {
    const { dx: liveDx, dy: liveDy } = readLiveDirection();

    for (const player of activeSnapshot.players) {
      if (!player.alive) continue;
      const radius = player.radius;

      if (player.id === playerId && localTrack.initialized) {
        const frameDt = Math.min(0.05, Math.max(0.001, (now - localTrack.lastFrameAt) / 1000));
        localTrack.lastFrameAt = now;
        const speed = speedFor(player.credits);

        localTrack.renderX = clamp(localTrack.renderX + liveDx * speed * frameDt, radius, worldWidth - radius);
        localTrack.renderY = clamp(localTrack.renderY + liveDy * speed * frameDt, radius, worldHeight - radius);

        if (localTrack.serverSeq >= lastDirectionChangeSeq) {
          const oneWaySec = Math.min(0.12, (currentRttMs * 0.5 + 20) / 1000);
          const expectedX = clamp(localTrack.serverX + liveDx * speed * oneWaySec, radius, worldWidth - radius);
          const expectedY = clamp(localTrack.serverY + liveDy * speed * oneWaySec, radius, worldHeight - radius);
          const errX = expectedX - localTrack.renderX;
          const errY = expectedY - localTrack.renderY;
          const blend = Math.min(1, 6 * frameDt);

          if ((liveDx === 0 && Math.abs(errX) > 2) || Math.sign(errX) === liveDx || Math.abs(errX) > 45) {
            localTrack.renderX = clamp(localTrack.renderX + errX * blend, radius, worldWidth - radius);
          }
          if ((liveDy === 0 && Math.abs(errY) > 2) || Math.sign(errY) === liveDy || Math.abs(errY) > 45) {
            localTrack.renderY = clamp(localTrack.renderY + errY * blend, radius, worldHeight - radius);
          }
        }

        player.x = localTrack.renderX;
        player.y = localTrack.renderY;
      } else {
        const track = remoteTracks.get(player.id);
        if (!track || track.history.length === 0) continue;
        const frameDt = Math.min(0.05, Math.max(0.001, (now - track.lastFrameAt) / 1000));
        track.lastFrameAt = now;
        const history = track.history;
        const renderTime = now - INTERPOLATION_OFFSET_MS;
        let targetX = track.renderX;
        let targetY = track.renderY;

        if (history.length === 1 || renderTime <= history[0].time) {
          targetX = history[0].x;
          targetY = history[0].y;
        } else {
          const latest = history[history.length - 1];
          if (renderTime <= latest.time) {
            for (let i = 0; i < history.length - 1; i++) {
              const s0 = history[i];
              const s1 = history[i + 1];
              if (renderTime >= s0.time && renderTime <= s1.time) {
                const span = Math.max(1, s1.time - s0.time);
                const alpha = (renderTime - s0.time) / span;
                targetX = s0.x + (s1.x - s0.x) * alpha;
                targetY = s0.y + (s1.y - s0.y) * alpha;
                break;
              }
            }
          } else {
            const extraSec = Math.min(MAX_DEAD_RECKONING_MS, renderTime - latest.time) / 1000;
            targetX = clamp(latest.x + latest.vx * extraSec, radius, worldWidth - radius);
            targetY = clamp(latest.y + latest.vy * extraSec, radius, worldHeight - radius);
          }
        }
        const smooth = Math.min(1, 22 * frameDt);
        track.renderX += (targetX - track.renderX) * smooth;
        track.renderY += (targetY - track.renderY) * smooth;
        player.x = track.renderX;
        player.y = track.renderY;
      }
    }
  } else {
    localTrack.lastFrameAt = now;
  }
  requestAnimationFrame(animateNetworkEntities);
}
requestAnimationFrame(animateNetworkEntities);

// Application generates player intent at a fixed rate; transport may decide
// how to encode, aggregate and transmit it. Do not change the game rules.
window.setInterval(() => {
  flushInputIfNeeded(false);
}, 50);
ui.start();


