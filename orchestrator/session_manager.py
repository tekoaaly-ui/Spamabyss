import json
from dataclasses import asdict, dataclass
from datetime import datetime, timezone


@dataclass
class CallSession:
    call_id: str
    scam_type: str
    start_time: str
    turn_count: int = 0
    ai_speaking: bool = False
    status: str = "active"


class SessionManager:
    def __init__(self, redis=None):
        self.redis = redis
        self.sessions: dict[str, CallSession] = {}

    def _session_key(self, call_id: str) -> str:
        return f"session:{call_id}"

    async def _sync_call_summary(self, call_id: str, **updates) -> None:
        if not self.redis:
            return
        try:
            raw = await self.redis.get(f"call:{call_id}")
            if not raw:
                return
            call = json.loads(raw)
            call.update(updates)
            await self.redis.set(f"call:{call_id}", json.dumps(call))
        except Exception:
            pass

    async def create(self, call_id: str, scam_type: str = "unknown") -> CallSession:
        session = CallSession(
            call_id=call_id,
            scam_type=scam_type,
            start_time=datetime.now(timezone.utc).isoformat()
        )
        self.sessions[call_id] = session
        if self.redis:
            mapping = asdict(session)
            mapping["ai_speaking"] = "1" if session.ai_speaking else "0"
            await self.redis.hset(self._session_key(call_id), mapping=mapping)
        return session

    async def add_turn(self, call_id: str, role: str, text: str, audio_index=None) -> None:
        session = self.sessions.get(call_id)
        if session:
            session.turn_count += 1
            if self.redis:
                payload = {"role": role, "text": text, "turn_count": session.turn_count}
                if audio_index is not None:
                    payload["audio_index"] = audio_index
                await self.redis.hset(self._session_key(call_id), mapping={"turn_count": session.turn_count})
                await self.redis.rpush(f"call:{call_id}:transcript", json.dumps(payload))
                await self._sync_call_summary(call_id, turns=session.turn_count)

    async def close(self, call_id: str) -> None:
        session = self.sessions.get(call_id)
        if not session:
            return
        session.status = "completed"
        if self.redis:
            await self.redis.hset(self._session_key(call_id), mapping={"status": "completed"})
            await self._sync_call_summary(call_id, status="completed")

    async def close_all(self) -> None:
        for call_id in list(self.sessions.keys()):
            await self.close(call_id)
