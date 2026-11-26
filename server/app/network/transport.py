"""Student-editable baseline WebSocket game transport.

The simulator control channel (/sim/ws) never changes game state.
Scripted browser actions must traverse this *ordinary* application transport.
Teams replacing WebSocket must implement equivalent scenario action/ack support
in their own data-plane adapter, keeping the published input/output contract.
"""
from __future__ import annotations

import asyncio
from collections import defaultdict
import logging
import socket
import time
from typing import TYPE_CHECKING
from aiohttp import WSMsgType, web
from .protocol import (
    decode_message,
    encode_message,
    parse_client_timestamp,
    parse_input,
    parse_move_batch,
)
from ..game.service import GameService

if TYPE_CHECKING:
    from ..simulator.transport import SimulatorTransport, SimRun

logger = logging.getLogger(__name__)
RECONNECT_GRACE_SECONDS = 15.0
MAX_INPUT_PACKETS_PER_SEC = 120

class GameTransport:
    def __init__(self, service: GameService):
        self.service = service
        self.simulator: SimulatorTransport | None = None
        self.sockets: dict[str, web.WebSocketResponse] = {}
        self.player_sockets: dict[str, set[web.WebSocketResponse]] = defaultdict(set)
        self.disconnect_timers: dict[str, asyncio.Task[None]] = {}

    def install_routes(self, app: web.Application) -> None:
        app.router.add_get('/ws', self.websocket)

    def _cancel_disconnect_timer(self, player_id: str) -> None:
        task = self.disconnect_timers.pop(player_id, None)
        if task is not None and not task.done():
            task.cancel()

    async def _delayed_leave(self, player_id: str) -> None:
        try:
            await asyncio.sleep(RECONNECT_GRACE_SECONDS)
            if not self.player_sockets.get(player_id):
                self.sockets.pop(player_id, None)
                self.player_sockets.pop(player_id, None)
                self.service.leave(player_id)
        except asyncio.CancelledError:
            pass
        finally:
            self.disconnect_timers.pop(player_id, None)

    async def _wait_for_canonical_sim_order(
        self,
        ctx: SimRun,
        actor: str,
        tick: int,
    ) -> None:
        if ctx.mode != 'realtime':
            return
        scheduled = ctx.expected.get(tick, {})
        if len(scheduled) <= 1:
            return
        prior_actors: list[str] = []
        for scheduled_actor in scheduled:
            if scheduled_actor == actor:
                break
            prior_actors.append(scheduled_actor)
        if not prior_actors:
            return
        deadline = time.monotonic() + 0.018
        while time.monotonic() < deadline and ctx.pending_tick == tick:
            all_prior_done = all(
                len(ctx.confirmed.get((tick, prev_actor), ())) >= len(scheduled[prev_actor])
                for prev_actor in prior_actors
            )
            if all_prior_done:
                break
            await asyncio.sleep(0.0005)

    async def websocket(self, request: web.Request) -> web.WebSocketResponse:
        ws = web.WebSocketResponse(heartbeat=30, max_msg_size=8192)
        await ws.prepare(request)
        raw_sock = request.transport.get_extra_info('socket') if request.transport else None
        if raw_sock is not None:
            try:
                raw_sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
            except OSError:
                pass
        player_id: str | None = None
        sim_run: str | None = None
        sim_actor: str | None = None
        explicit_leave = False
        rate_window_start = time.monotonic()
        packets_in_window = 0
        try:
            async for packet in ws:
                if packet.type != WSMsgType.TEXT:
                    continue
                now = time.monotonic()
                if now - rate_window_start >= 1.0:
                    rate_window_start = now
                    packets_in_window = 0
                packets_in_window += 1
                data = decode_message(packet.data)
                if data is None:
                    await ws.send_json({'type': 'error', 'message': 'Invalid message JSON'})
                    continue
                kind = data.get('type')
                try:
                    ctx = None
                    event = None
                    tick = index = None
                    if 'sim_run' in data:
                        if not self.simulator:
                            raise ValueError('Scenario adapter disabled')
                        token, actor = data.get('sim_run'), data.get('sim_actor')
                        if not isinstance(token, str) or not isinstance(actor, str):
                            raise ValueError('Missing simulated run and actor')
                        if sim_run is not None and (token != sim_run or actor != sim_actor):
                            raise ValueError('Scenario actor cannot change on a connection')
                        ctx = self.simulator.authorize(token, actor)
                        tick, index = data.get('sim_tick'), data.get('sim_index')
                        if kind == 'join':
                            event = {'tick': tick, 'op': 'join', 'player': actor,
                                     'name': str(data.get('name', actor))}
                        elif kind == 'input':
                            action = parse_input(data)
                            if action is None:
                                raise ValueError('Invalid input action')
                            seq, dx, dy, cloak = action
                            event = {'tick': tick, 'op': 'input', 'player': actor,
                                     'seq': seq, 'dx': dx, 'dy': dy, 'cloak': cloak}
                        elif kind in ('leave', 'rejoin'):
                            event = {'tick': tick, 'op': kind, 'player': actor}
                        else:
                            raise ValueError('Unsupported scenario operation')
                        repeated = ctx.validate_data_action(actor, tick, index, event)
                        if repeated:
                            await ws.send_json({'type': 'sim_game_ack', 'tick': tick,
                                                'index': index, 'duplicate': True})
                            continue
                        if isinstance(tick, int):
                            await self._wait_for_canonical_sim_order(ctx, actor, tick)

                    if kind == 'join' and player_id is None:
                        if ctx:
                            player_id = ctx.player_id(actor)
                            welcome = self.service.sim_join(
                                actor, ctx.scenario['room'], token, event['name'])
                            sim_run, sim_actor = token, actor
                        else:
                            raw_session = data.get('session_id')
                            raw_skin = data.get('skin')
                            skin_val = int(raw_skin) if isinstance(raw_skin, (int, float, str)) and str(raw_skin).isdigit() else 1
                            welcome = self.service.join(
                                str(data.get('name', ''))[:18],
                                str(data.get('room', 'main')),
                                session_id=raw_session if isinstance(raw_session, str) else None,
                                skin=skin_val
                            )
                            player_id = welcome['id']
                        self._cancel_disconnect_timer(player_id)
                        self.sockets[player_id] = ws
                        self.player_sockets[player_id].add(ws)
                        await ws.send_json(welcome)
                        snapshot = self.service.snapshot_for(player_id)
                        if snapshot is not None:
                            await ws.send_json(snapshot)
                    elif kind == 'input' and player_id is not None:
                        if ctx is None and packets_in_window > MAX_INPUT_PACKETS_PER_SEC:
                            continue
                        if ctx is not None:
                            action = parse_input(data)
                            if action is None:
                                raise ValueError('Invalid movement or ability input')
                            self.service.apply_input(player_id, *action)
                        else:
                            moves = parse_move_batch(data)
                            if moves is None:
                                raise ValueError('Invalid movement or ability input')
                            client_ts = parse_client_timestamp(data)
                            self.service.apply_move_batch(player_id, moves, client_ts=client_ts)
                    elif kind == 'rejoin' and player_id is not None:
                        if not self.service.rejoin(player_id):
                            raise ValueError('Rejoin unavailable')
                    elif kind == 'leave' and player_id is not None:
                        explicit_leave = True
                        self._cancel_disconnect_timer(player_id)
                        self.service.leave(player_id)
                    elif kind == 'ping':
                        nonce = data.get('nonce')
                        if isinstance(nonce, (float, int)) and not isinstance(nonce, bool):
                            await ws.send_json({'type': 'pong', 'nonce': nonce})
                        continue
                    else:
                        raise ValueError('Join first or unknown message')
                    if ctx and event is not None:
                        ctx.confirm_data_action(actor, tick, index)
                        await ws.send_json({'type': 'sim_game_ack', 'tick': tick,
                                            'index': index, 'duplicate': False})
                except (ValueError, KeyError, TypeError) as exc:
                    await ws.send_json({'type': 'error', 'message': str(exc)})
        except (ConnectionResetError, asyncio.CancelledError):
            pass
        finally:
            if player_id:
                active_set = self.player_sockets.get(player_id)
                if active_set is not None:
                    active_set.discard(ws)
                if self.sockets.get(player_id) is ws:
                    remaining = next(iter(active_set), None) if active_set else None
                    if remaining is not None:
                        self.sockets[player_id] = remaining
                    else:
                        self.sockets.pop(player_id, None)
                if not active_set:
                    self.player_sockets.pop(player_id, None)
                    if explicit_leave or sim_run is not None or player_id not in self.service.player_to_session:
                        self._cancel_disconnect_timer(player_id)
                        self.service.leave(player_id)
                    else:
                        self._cancel_disconnect_timer(player_id)
                        self.disconnect_timers[player_id] = asyncio.create_task(
                            self._delayed_leave(player_id)
                        )
        return ws

    async def publish(self, snapshots: dict[str, dict]) -> None:
        jobs = []
        for player_id in list(self.service.player_rooms.keys()):
            room = self.service.player_rooms.get(player_id)
            if not room or room not in snapshots:
                continue
            targets = [s for s in self.player_sockets.get(player_id, ()) if not s.closed]
            if not targets:
                primary = self.sockets.get(player_id)
                if primary is not None and not primary.closed:
                    targets = [primary]
            if not targets:
                continue
            snapshot = self.service.replication_snapshot_for(player_id)
            if snapshot is not None:
                encoded = encode_message(snapshot)
                for sock in targets:
                    jobs.append(sock.send_str(encoded))
        if jobs:
            results = await asyncio.gather(*jobs, return_exceptions=True)
            for result in results:
                if isinstance(result, Exception):
                    logger.debug('Snapshot write error: %r', result)

    async def close(self) -> None:
        for task in list(self.disconnect_timers.values()):
            task.cancel()
        self.disconnect_timers.clear()
        all_sockets = {
            ws for sock_set in self.player_sockets.values() for ws in sock_set
        } | set(self.sockets.values())
        await asyncio.gather(*(ws.close() for ws in all_sockets),
                             return_exceptions=True)
