"""Student-editable room/session state and orchestration; do not change the rules."""
from __future__ import annotations
from dataclasses import dataclass
from hashlib import sha256
import re
import uuid
from .engine import World
from .rules import HEIGHT, ROOM_CAPACITY, SNAPSHOT_RATE, TICK_RATE, WIDTH

ROOM_NAME = re.compile(r'^[a-zA-Z0-9_-]{1,20}$')
SESSION_ID_PATTERN = re.compile(r'^[a-zA-Z0-9_-]{8,64}$')

@dataclass
class ClientProxy:
    player_id: str
    name: str
    room: str
    session_id: str | None = None
    last_items_version: int = -1
    last_event_id: int = 0


class GameService:
    def __init__(self) -> None:
        self.rooms: dict[str, World] = {}
        self.player_rooms: dict[str, str] = {}
        self.simulator_rooms: set[str] = set()
        self.client_proxies: dict[str, ClientProxy] = {}
        self.session_to_player: dict[str, str] = {}
        self.player_to_session: dict[str, str] = {}

    def normalize_session_id(self, raw_session_id: object) -> str | None:
        if isinstance(raw_session_id, str):
            cleaned = raw_session_id.strip()
            if SESSION_ID_PATTERN.fullmatch(cleaned):
                return cleaned
        return None

    def join(self, name: str, room: str, session_id: str | None = None, skin: int = 1) -> dict:
        if not ROOM_NAME.fullmatch(room):
            raise ValueError('Room must be 1-20 letters, numbers, _ or -')
        name = name.strip()[:18]
        if not name:
            raise ValueError('Player name required')
        valid_session = self.normalize_session_id(session_id)
        if valid_session and valid_session in self.session_to_player:
            existing_id = self.session_to_player[valid_session]
            existing_room = self.player_rooms.get(existing_id)
            if existing_room == room and room in self.rooms and existing_id in self.rooms[room].players:
                player = self.rooms[room].players[existing_id]
                player.name = name
                player.skin = skin
                proxy = self.client_proxies.get(existing_id)
                if proxy is not None:
                    proxy.name = name
                    proxy.last_items_version = -1
                else:
                    self.client_proxies[existing_id] = ClientProxy(
                        player_id=existing_id,
                        name=name,
                        room=room,
                        session_id=valid_session,
                    )
                return {
                    'type': 'welcome', 'id': existing_id, 'room': room, 'width': WIDTH,
                    'height': HEIGHT, 'tick_rate': TICK_RATE, 'snapshot_rate': SNAPSHOT_RATE,
                    'room_capacity': ROOM_CAPACITY, 'session_id': valid_session, 'resumed': True,
                }
            elif existing_room is not None:
                self.leave(existing_id)

        if room not in self.rooms:
            seed = int.from_bytes(sha256(room.encode()).digest()[:4], 'big')
            self.rooms[room] = World(room, seed)
        player_id = uuid.uuid4().hex[:12]
        self.rooms[room].add_player(player_id, name, skin=skin)
        self.player_rooms[player_id] = room
        self.client_proxies[player_id] = ClientProxy(
            player_id=player_id,
            name=name,
            room=room,
            session_id=valid_session,
        )
        if valid_session:
            self.session_to_player[valid_session] = player_id
            self.player_to_session[player_id] = valid_session
        welcome_msg: dict = {
            'type': 'welcome', 'id': player_id, 'room': room, 'width': WIDTH,
            'height': HEIGHT, 'tick_rate': TICK_RATE, 'snapshot_rate': SNAPSHOT_RATE,
            'room_capacity': ROOM_CAPACITY,
        }
        if valid_session:
            welcome_msg['session_id'] = valid_session
            welcome_msg['resumed'] = False
        return welcome_msg

    def start_sim_room(self, room: str) -> None:
        if room in self.rooms:
            raise ValueError('Scenario room already in use')
        seed = int.from_bytes(sha256(room.encode()).digest()[:4], 'big')
        self.rooms[room] = World(room, seed)
        self.simulator_rooms.add(room)

    def sim_join(self, actor: str, room: str, run_id: str, name: str) -> dict:
        if room not in self.simulator_rooms:
            raise ValueError('Scenario room is not reserved')
        player_id = f'_sim_{run_id}_{actor}'
        self.rooms[room].add_player(player_id, name)
        self.player_rooms[player_id] = room
        self.client_proxies[player_id] = ClientProxy(
            player_id=player_id,
            name=name,
            room=room,
            session_id=None,
        )
        return {'type': 'welcome', 'id': player_id, 'room': room,
                'width': WIDTH, 'height': HEIGHT, 'tick_rate': TICK_RATE,
                'snapshot_rate': SNAPSHOT_RATE, 'room_capacity': ROOM_CAPACITY}

    def sim_step(self, room: str) -> dict:
        if room not in self.simulator_rooms or room not in self.rooms:
            raise ValueError('Scenario room unavailable')
        self.rooms[room].step()
        return self.rooms[room].snapshot(reveal_hidden=True)

    def finish_sim_room(self, room: str) -> None:
        if room in self.simulator_rooms:
            for player_id in list(self.rooms.get(room).players if room in self.rooms else []):
                self.player_rooms.pop(player_id, None)
                self.client_proxies.pop(player_id, None)
            self.rooms.pop(room, None)
            self.simulator_rooms.discard(room)

    def leave(self, player_id: str) -> None:
        room = self.player_rooms.pop(player_id, None)
        self.client_proxies.pop(player_id, None)
        session_id = self.player_to_session.pop(player_id, None)
        if session_id and self.session_to_player.get(session_id) == player_id:
            self.session_to_player.pop(session_id, None)
        if room is not None and room in self.rooms:
            self.rooms[room].remove_player(player_id)
            if not self.rooms[room].players and room not in self.simulator_rooms:
                del self.rooms[room]

    def rejoin(self, player_id: str) -> bool:
        room = self.player_rooms.get(player_id)
        return self.rooms[room].rejoin(player_id) if room else False

    def apply_input(
        self,
        player_id: str,
        seq: int,
        dx: int,
        dy: int,
        cloak: bool,
        client_ts: float = 0.0,
    ) -> bool:
        room = self.player_rooms.get(player_id)
        return self.rooms[room].accept_input(player_id, seq, dx, dy, cloak, client_ts=client_ts) if room else False

    def apply_move_batch(
        self,
        player_id: str,
        moves: list[tuple[int, int, int, bool]],
        client_ts: float = 0.0,
    ) -> bool:
        room = self.player_rooms.get(player_id)
        if not room or room not in self.rooms:
            return False
        world = self.rooms[room]
        applied = False
        for idx, (seq, dx, dy, cloak) in enumerate(moves):
            ts = client_ts if idx == len(moves) - 1 else 0.0
            if world.accept_input(player_id, seq, dx, dy, cloak, client_ts=ts):
                applied = True
        return applied

    def snapshot_for(self, player_id: str) -> dict | None:
        room = self.player_rooms.get(player_id)
        if not room or room not in self.rooms:
            return None
        world = self.rooms[room]
        snap = world.snapshot(viewer_id=player_id)
        proxy = self.client_proxies.get(player_id)
        if proxy is not None:
            proxy.last_items_version = world.items_version
            proxy.last_event_id = world.event_id
        return snap

    def replication_snapshot_for(self, player_id: str) -> dict | None:
        room = self.player_rooms.get(player_id)
        if not room or room not in self.rooms:
            return None
        world = self.rooms[room]
        proxy = self.client_proxies.get(player_id)
        if proxy is None or proxy.last_items_version < 0:
            return self.snapshot_for(player_id)
        payload, items_ver, evt_id = world.delta_snapshot(
            viewer_id=player_id,
            last_items_version=proxy.last_items_version,
            last_event_id=proxy.last_event_id,
        )
        proxy.last_items_version = items_ver
        proxy.last_event_id = evt_id
        return payload

    def advance(self) -> dict[str, dict]:
        for room, world in self.rooms.items():
            if room not in self.simulator_rooms:
                world.step()
        return {room: world.snapshot(reveal_hidden=True) for room, world in self.rooms.items()}
