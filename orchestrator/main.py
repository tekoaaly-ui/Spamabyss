import asyncio
import base64
import io
import json
import os
import time
import wave
from contextlib import suppress

from aiohttp import web
import redis.asyncio as redis
from dotenv import load_dotenv

from ai_pipeline import AIPipeline
from audiosocket_server import AudioSocketServer
from credential_generator import CredentialGenerator
from intelligence_extractor import IntelligenceExtractor
from session_manager import SessionManager
from vad_processor import VADProcessor

load_dotenv()


class HoneypotOrchestrator:
    def __init__(self):
        self.redis = None
        self.vad = VADProcessor()
        self.cred_gen = CredentialGenerator()
        self.sessions = SessionManager()
        self.intel = IntelligenceExtractor()
        self.server = AudioSocketServer(
            host="0.0.0.0",
            port=int(os.getenv("AUDIOSOCKET_PORT", "9000")),
            on_call=self.handle_call
        )
        self.http_app = web.Application()
        self.http_app.add_routes([web.post("/internal/demo-call", self.demo_call_endpoint)])
        self.http_runner = None
        self.http_site = None

    def _create_background_task(self, coro) -> None:
        task = asyncio.create_task(coro)
        task.add_done_callback(self._log_background_task)

    def _log_background_task(self, task: asyncio.Task) -> None:
        try:
            task.result()
        except Exception as exc:
            print(f"Background demo task failed: {exc}")

    async def setup(self) -> None:
        try:
            self.redis = redis.from_url(os.getenv("REDIS_URL", "redis://localhost:6379"))
            await self.redis.ping()
            self.cred_gen.redis = self.redis
            self.sessions.redis = self.redis
            self.intel.redis = self.redis
        except Exception as exc:
            print(f"Redis unavailable, continuing in memory: {exc}")
            self.redis = None

    async def handle_call(self, call_id, audio_stream):
        scam_type = "unknown"
        ai = AIPipeline(scam_type=scam_type)
        session = await self.sessions.create(call_id, scam_type)
        credentials = await self.cred_gen.credentials(call_id)
        started = time.monotonic()
        audio_buffer = bytearray()
        last_voice = time.monotonic()

        try:
            greeting = await ai.generate_response("Saluda brevemente al llamante.", credentials, session.turn_count)
            greeting_audio = await ai.synthesize(greeting)
            greeting_index = await self._store_audio_clip(call_id, greeting_audio)
            await self.sessions.add_turn(call_id, "assistant", greeting, greeting_index)
            await self._send_audio(audio_stream, greeting_audio)

            async for chunk in audio_stream:
                if time.monotonic() - started > 45 * 60:
                    break

                if self.vad.is_speech(chunk):
                    audio_buffer.extend(chunk)
                    last_voice = time.monotonic()
                    continue

                if len(audio_buffer) > 8000 and time.monotonic() - last_voice > 0.5:
                    await self._process_turn(ai, call_id, session, credentials, bytes(audio_buffer), audio_stream)
                    audio_buffer.clear()
        finally:
            await self.sessions.close(call_id)

    async def _process_turn(self, ai, call_id, session, credentials, audio_bytes, audio_stream):
        user_text = await ai.transcribe(audio_bytes)
        if not user_text:
            return

        await self.sessions.add_turn(call_id, "user", user_text)
        await self.intel.analyze(call_id, user_text)
        response = await ai.generate_response(user_text, credentials, session.turn_count)
        response_audio = await ai.synthesize(response)
        response_index = await self._store_audio_clip(call_id, response_audio)
        await self.sessions.add_turn(call_id, "assistant", response, response_index)
        await self._send_audio(audio_stream, response_audio)

    async def _send_audio(self, audio_stream, audio_bytes: bytes) -> None:
        for index in range(0, len(audio_bytes), 320):
            await audio_stream.send(audio_bytes[index:index + 320])
            await asyncio.sleep(0.02)

    async def _store_audio_clip(self, call_id: str, audio_bytes: bytes) -> int:
        if not self.redis:
            return -1
        wav_bytes = self._pcm_to_wav_bytes(audio_bytes)
        payload = json.dumps({
            "mime_type": "audio/wav",
            "audio_b64": base64.b64encode(wav_bytes).decode("ascii")
        })
        return await self.redis.rpush(f"call:{call_id}:audio", payload) - 1

    def _pcm_to_wav_bytes(self, audio_bytes: bytes) -> bytes:
        buffer = io.BytesIO()
        with wave.open(buffer, "wb") as wav_file:
            wav_file.setnchannels(1)
            wav_file.setsampwidth(2)
            wav_file.setframerate(16000)
            wav_file.writeframes(audio_bytes)
        return buffer.getvalue()

    async def demo_call_endpoint(self, request: web.Request) -> web.Response:
        data = await request.json()
        call_id = data.get("callId")
        caller = data.get("caller", "+12025551234")
        scam_type = data.get("scamType", "tech_support")
        steps = data.get("steps") or [
            {
                "user": "Hola, le llamo del soporte tecnico de Microsoft. Hemos detectado actividad sospechosa en su ordenador.",
                "assistant": "Vaya, pues menos mal que ha llamado. Lo tengo encendido, pero va un poco lento desde esta manana."
            },
            {
                "user": "Necesito que se siente delante del equipo y siga mis instrucciones para bloquear el acceso no autorizado.",
                "assistant": "Si, si, espere que me pongo las gafas. Un momento... vale, ya estoy delante. Digame despacio que yo con esto me lio."
            },
            {
                "user": "Lo primero es abrir una ventana de ejecutar para que yo pueda comprobar el identificador del sistema.",
                "assistant": "De acuerdo. Espere, que antes voy a por papel para apuntarlo todo y no equivocarme, que luego mi hijo me regana."
            }
        ]

        if not call_id:
            return web.json_response({"error": "callId required"}, status=400)

        self._create_background_task(self.run_demo_call(call_id, caller, scam_type, steps))
        return web.json_response({"ok": True, "callId": call_id}, status=202)

    async def run_demo_call(self, call_id: str, caller: str, scam_type: str, steps: list[dict]) -> None:
        ai = AIPipeline(scam_type=scam_type)
        await self.sessions.create(call_id, scam_type)
        try:
            for step in steps:
                await asyncio.sleep(1.2)
                user_text = str(step.get("user", "")).strip()
                assistant_text = str(step.get("assistant", "")).strip()
                if not user_text or not assistant_text:
                    continue
                await self.sessions.add_turn(call_id, "user", user_text)
                await self.intel.analyze(call_id, user_text)
                audio_index = None
                try:
                    response_audio = await ai.synthesize(assistant_text)
                    maybe_index = await self._store_audio_clip(call_id, response_audio)
                    audio_index = maybe_index if maybe_index >= 0 else None
                except Exception as exc:
                    print(f"Demo TTS failed for {call_id}: {exc}")
                await self.sessions.add_turn(call_id, "assistant", assistant_text, audio_index)
        finally:
            await self.sessions.close(call_id)

    async def _start_http_server(self) -> None:
        port = int(os.getenv("ORCHESTRATOR_HTTP_PORT", "9001"))
        self.http_runner = web.AppRunner(self.http_app)
        await self.http_runner.setup()
        self.http_site = web.TCPSite(self.http_runner, "0.0.0.0", port)
        await self.http_site.start()

    async def start(self):
        await self.setup()
        await self._start_http_server()
        await self.server.start()

    async def shutdown(self):
        await self.sessions.close_all()
        if self.http_runner:
            with suppress(Exception):
                await self.http_runner.cleanup()
        if self.redis:
            with suppress(Exception):
                await self.redis.aclose()


async def main():
    orchestrator = HoneypotOrchestrator()
    try:
        await orchestrator.start()
    finally:
        await orchestrator.shutdown()


if __name__ == "__main__":
    asyncio.run(main())
