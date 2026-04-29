import webrtcvad


class VADProcessor:
    def __init__(self, aggressiveness: int = 3, sample_rate: int = 16000, frame_ms: int = 20):
        self.vad = webrtcvad.Vad(aggressiveness)
        self.sample_rate = sample_rate
        self.frame_bytes = int(sample_rate * frame_ms / 1000) * 2

    def is_speech(self, audio_chunk: bytes) -> bool:
        if not audio_chunk:
            return False

        frames = [
            audio_chunk[i:i + self.frame_bytes]
            for i in range(0, len(audio_chunk), self.frame_bytes)
        ]
        valid_frames = [frame for frame in frames if len(frame) == self.frame_bytes]
        if not valid_frames:
            return False

        speech_frames = sum(1 for frame in valid_frames if self.vad.is_speech(frame, self.sample_rate))
        return speech_frames / len(valid_frames) >= 0.5
