"""Student-editable baseline JSON message encoding and input decoding."""
from __future__ import annotations

import json
from typing import Any


MAX_SAFE_SEQ = 2**53
MAX_MOVES_PER_PACKET = 4

def decode_message(raw: str) -> dict[str, Any] | None:
    if not isinstance(raw, (str, bytes, bytearray)):
        return None
    try:
        obj = json.loads(raw)
        return obj if isinstance(obj, dict) else None
    except (ValueError, TypeError):
        return None


def encode_message(obj: dict[str, Any]) -> str:
    return json.dumps(obj, separators=(',', ':'), ensure_ascii=False)


def parse_input(data: dict[str, Any]) -> tuple[int, int, int, bool] | None:
    if not isinstance(data, dict):
        return None
    seq, dx, dy = data.get('seq'), data.get('dx'), data.get('dy')
    cloak = data.get('cloak')
    if not isinstance(seq, int) or isinstance(seq, bool) or not 0 <= seq <= MAX_SAFE_SEQ:
        return None
    if not all(isinstance(v, int) and not isinstance(v, bool) and v in (-1, 0, 1) for v in (dx, dy)):
        return None
    if abs(dx) + abs(dy) > 1 or not isinstance(cloak, bool):
        return None
    return seq, dx, dy, cloak


def parse_client_timestamp(data: dict[str, Any]) -> float:
    ts = data.get('client_ts')
    if isinstance(ts, (int, float)) and not isinstance(ts, bool) and 0.0 <= float(ts) <= 1e16:
        return float(ts)
    return 0.0


def parse_move_batch(data: dict[str, Any]) -> list[tuple[int, int, int, bool]] | None:
    primary = parse_input(data)
    if primary is None:
        return None
    raw_moves = data.get('moves')
    if not isinstance(raw_moves, list) or not raw_moves:
        return [primary]
    parsed_moves: list[tuple[int, int, int, bool]] = []
    for item in raw_moves[-MAX_MOVES_PER_PACKET:]:
        if not isinstance(item, dict):
            continue
        move = parse_input({
            'seq': item.get('seq'),
            'dx': item.get('dx'),
            'dy': item.get('dy'),
            'cloak': item.get('cloak', False),
        })
        if move is not None:
            parsed_moves.append(move)
    if not parsed_moves or parsed_moves[-1][0] != primary[0]:
        parsed_moves.append(primary)
    parsed_moves.sort(key=lambda m: m[0])
    return parsed_moves

