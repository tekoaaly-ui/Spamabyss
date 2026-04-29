import json
import os
import tempfile
import wave
from pathlib import Path

import aiohttp
import edge_tts
from dotenv import load_dotenv
from pydub import AudioSegment

try:
    from prompts.loader import load_system_prompt
except Exception:
    load_system_prompt = None

load_dotenv()

PERSONAS_PATH = Path(__file__).resolve().parent.parent / "config" / "personas.json"

OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions"
GROQ_TRANSCRIBE_URL = "https://api.groq.com/openai/v1/audio/transcriptions"
DEFAULT_MODEL = "meta-llama/llama-3.3-70b-instruct:free"


class AIPipeline:
    def __init__(self, scam_type: str = "unknown"):
        self.scam_type = scam_type
        self.history: list[dict[str, str]] = []

    async def transcribe(self, audio_bytes: bytes) -> str:
        api_key = os.getenv("GROQ_API_KEY")
        if not api_key:
            return ""

        wav_path = self._write_temp_wav(audio_bytes)
        try:
            form = aiohttp.FormData()
            form.add_field("model", "whisper-large-v3-turbo")
            form.add_field("language", "es")
            form.add_field(
                "file",
                wav_path.read_bytes(),
                filename="audio.wav",
                content_type="audio/wav"
            )
            async with aiohttp.ClientSession() as session:
                async with session.post(
                    GROQ_TRANSCRIBE_URL,
                    data=form,
                    headers={"Authorization": f"Bearer {api_key}"},
                    timeout=30
                ) as response:
                    response.raise_for_status()
                    data = await response.json()
                    return data.get("text", "").strip()
        finally:
            wav_path.unlink(missing_ok=True)

    async def generate_response(self, user_input: str, credentials=None, turn_count: int = 0) -> str:
        self.history.append({"role": "user", "content": user_input})
        self.history = self.history[-20:]

        api_key = os.getenv("OPENROUTER_API_KEY")
        if not api_key:
            response = "Ay, espere un momento, por favor. Estoy buscando mis datos y no quiero equivocarme."
            self.history.append({"role": "assistant", "content": response})
            return response

        system_prompt = self._get_system_prompt(credentials or {}, turn_count)
        payload = {
            "model": os.getenv("OPENROUTER_MODEL", DEFAULT_MODEL),
            "temperature": 0.85,
            "max_tokens": 180,
            "messages": [
                {"role": "system", "content": system_prompt},
                *self.history
            ]
        }

        async with aiohttp.ClientSession() as session:
            async with session.post(
                OPENROUTER_URL,
                json=payload,
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "HTTP-Referer": "http://localhost:3000",
                    "X-Title": "SIP-Sentinel Zero Cost"
                },
                timeout=30
            ) as response:
                response.raise_for_status()
                data = await response.json()
                answer = data["choices"][0]["message"]["content"].strip()
                self.history.append({"role": "assistant", "content": answer})
                self.history = self.history[-20:]
                return answer

    async def synthesize(self, text: str) -> bytes:
        voice = self._get_voice()
        with tempfile.NamedTemporaryFile(suffix=".mp3", delete=False) as tmp:
            mp3_path = Path(tmp.name)

        try:
            communicate = edge_tts.Communicate(text, voice)
            await communicate.save(str(mp3_path))
            audio = AudioSegment.from_mp3(mp3_path)
            audio = audio.set_frame_rate(16000).set_channels(1).set_sample_width(2)
            return audio.raw_data
        finally:
            mp3_path.unlink(missing_ok=True)

    def _get_system_prompt(self, credentials: dict, turn_count: int) -> str:
        persona_prompt = self._load_persona_prompt()
        if persona_prompt:
            return persona_prompt

        if load_system_prompt:
            return load_system_prompt(self.scam_type, credentials, turn_count)

        return (
            "Eres Don Sebastian Marquez, 68 anos. Mantienes al estafador hablando "
            "con dudas, pausas y divagaciones. Responde siempre en espanol, en primera persona, "
            "sin romper personaje."
        )

    def _load_persona_prompt(self) -> str:
        try:
            if PERSONAS_PATH.exists():
                personas = json.loads(PERSONAS_PATH.read_text(encoding="utf-8"))
                default = next((p for p in personas if p.get("isDefault")), personas[0])
                if default and default.get("basePrompt"):
                    return default["basePrompt"]
        except Exception:
            pass
        return ""

    def _get_voice(self) -> str:
        try:
            if PERSONAS_PATH.exists():
                personas = json.loads(PERSONAS_PATH.read_text(encoding="utf-8"))
                default = next((p for p in personas if p.get("isDefault")), personas[0])
                if default and default.get("voice"):
                    return default["voice"]
        except Exception:
            pass
        return os.getenv("TTS_VOICE", "es-MX-JorgeNeural")

    def _write_temp_wav(self, audio_bytes: bytes) -> Path:
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
            path = Path(tmp.name)

        with wave.open(str(path), "wb") as wav_file:
            wav_file.setnchannels(1)
            wav_file.setsampwidth(2)
            wav_file.setframerate(16000)
            wav_file.writeframes(audio_bytes)

        return path
