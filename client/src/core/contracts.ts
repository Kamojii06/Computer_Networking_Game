/** STUDENT-EDITABLE: baseline client state contract. The grading contract is behavioral. */
export type MoveEntry = {
  seq: number;
  dx: number;
  dy: number;
  cloak: boolean;
  timestamp?: number;
  deltaTime?: number;
};

export type Action = {
  seq: number;
  dx: number;
  dy: number;
  cloak: boolean;
  client_ts?: number;
  moves?: Array<{ seq: number; dx: number; dy: number; cloak: boolean }>;
};

export type PlayerState = {
  id: string;
  name: string;
  x: number;
  y: number;
  credits: number;
  radius: number;
  alive: boolean;
  invisible: boolean;
  dx?: number;
  dy?: number;
  seq?: number;
  ack_ts?: number;
  skin?: number;
};

export type ItemState = {
  id: number;
  tier: 'small' | 'medium' | 'large';
  value: number;
  x: number;
  y: number;
  radius: number;
};

export type GameEvent = {
  id: number;
  type: 'join' | 'rejoin' | 'leave' | 'start' | 'collect' | 'cloak' | 'kill' | 'finish' | 'decay';
  tick: number;
  actor?: string;
  target?: string;
  tier?: string;
  value?: number;
  transferred?: number;
  amount?: number;
  credits?: number;
  cost?: number;
  winner?: string | null;
  round?: number;
};

export type Snapshot = {
  type: 'snapshot';
  room: string;
  tick: number;
  phase: 'waiting' | 'running' | 'finished';
  round: number;
  winner: string | null;
  players: PlayerState[];
  items: ItemState[];
  events: GameEvent[];
  delta?: boolean;
  items_ver?: number;
};

export type Welcome = {
  type: 'welcome';
  id: string;
  room: string;
  width: number;
  height: number;
  tick_rate: number;
  snapshot_rate: number;
  room_capacity: number;
  session_id?: string;
  resumed?: boolean;
};

export type ConnectionOptions = {
  name: string;
  room: string;
  session_id?: string;
  skin?: number;
};

export type NetworkHooks = {
  onWelcome(message: Welcome): void;
  onSnapshot(message: Snapshot): void;
  onPong(rttMs: number): void;
  onStatus(status: string): void;
};

