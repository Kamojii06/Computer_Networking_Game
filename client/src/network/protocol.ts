/** STUDENT-EDITABLE: baseline JSON message encoding and decoding. */
import type { Action, GameEvent, ItemState, Snapshot, Welcome } from '../core/contracts';
export type ServerMessage =
  | Welcome
  | Snapshot
  | { type: 'pong'; nonce: number }
  | { type: 'error'; message: string };

let cachedRoom = '';
let cachedItems: ItemState[] = [];
let cachedEvents: GameEvent[] = [];
const seenEventIds = new Set<number>();

export const protocolStats = {
  bytesReceived: 0,
  bytesSent: 0,
  snapshotsReceived: 0,
  deltaSnapshotsReceived: 0,
  estimatedBytesSaved: 0,
};

export function resetReplicationCache(): void {
  cachedRoom = '';
  cachedItems = [];
  cachedEvents = [];
  seenEventIds.clear();
}

export function encodeInput(action: Action): string {
  const payload = JSON.stringify({ type: 'input', ...action });
  protocolStats.bytesSent += payload.length;
  return payload;
}

export function reconstructSnapshot(record: Record<string, unknown>): Snapshot {
  const room = typeof record.room === 'string' ? record.room : '';
  if (room && room !== cachedRoom) {
    cachedRoom = room;
    cachedItems = [];
    cachedEvents = [];
    seenEventIds.clear();
  }

  if (Array.isArray(record.items)) {
    cachedItems = record.items as ItemState[];
  } else if (Array.isArray(record.items_patch)) {
    const patchList = record.items_patch as ItemState[];
    const patchById = new Map(patchList.map(item => [item.id, item]));
    cachedItems = cachedItems.map(item => patchById.get(item.id) ?? item);
    for (const patched of patchList) {
      if (!cachedItems.some(item => item.id === patched.id)) {
        cachedItems.push(patched);
      }
    }
    record.items = cachedItems;
    protocolStats.deltaSnapshotsReceived += 1;
    protocolStats.estimatedBytesSaved += Math.max(0, (32 - patchList.length) * 52);
  } else {
    record.items = cachedItems;
    protocolStats.deltaSnapshotsReceived += 1;
    protocolStats.estimatedBytesSaved += 1650;
  }

  if (Array.isArray(record.events)) {
    const incomingEvents = record.events as GameEvent[];
    if (record.delta === true) {
      for (const evt of incomingEvents) {
        if (evt && typeof evt.id === 'number' && !seenEventIds.has(evt.id)) {
          seenEventIds.add(evt.id);
          cachedEvents.push(evt);
        }
      }
      if (cachedEvents.length > 32) {
        cachedEvents = cachedEvents.slice(-32);
      }
      record.events = [...cachedEvents];
    } else {
      cachedEvents = [...incomingEvents];
      seenEventIds.clear();
      for (const evt of cachedEvents) {
        if (evt && typeof evt.id === 'number') {
          seenEventIds.add(evt.id);
        }
      }
    }
  } else {
    record.events = [...cachedEvents];
  }

  return record as unknown as Snapshot;
}

export function decodeServerMessage(raw: string): ServerMessage | null {
  try {
    protocolStats.bytesReceived += raw.length;
    const data: unknown = JSON.parse(raw);
    if (data === null || typeof data !== 'object' || !('type' in data)) return null;
    const record = data as Record<string, unknown>;
    if (record.type === 'welcome' && typeof record.id === 'string') {
      resetReplicationCache();
      cachedRoom = typeof record.room === 'string' ? record.room : '';
      return record as Welcome;
    }
    if (record.type === 'snapshot' && typeof record.tick === 'number' && Array.isArray(record.players)) {
      protocolStats.snapshotsReceived += 1;
      return reconstructSnapshot(record);
    }
    if (record.type === 'pong' && typeof record.nonce === 'number') {
      return { type: 'pong', nonce: record.nonce };
    }
    if (record.type === 'error' && typeof record.message === 'string') {
      return { type: 'error', message: record.message };
    }
    return null;
  } catch {
    return null;
  }
}

