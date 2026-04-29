import asyncio
import struct

HANGUP = 0x00
UUID = 0x01
AUDIO = 0x10
ERROR = 0xFF


class AudioStream:
    def __init__(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter, call_id: str):
        self.reader = reader
        self.writer = writer
        self.call_id = call_id
        self.queue: asyncio.Queue[bytes | None] = asyncio.Queue()
        self.closed = False

    async def send(self, audio_bytes: bytes) -> None:
        if self.closed or self.writer.is_closing():
            return
        header = struct.pack(">BH", AUDIO, len(audio_bytes))
        self.writer.write(header + audio_bytes)
        await self.writer.drain()

    async def close(self) -> None:
        self.closed = True
        if not self.writer.is_closing():
            self.writer.close()
            await self.writer.wait_closed()

    def __aiter__(self):
        return self

    async def __anext__(self) -> bytes:
        chunk = await self.queue.get()
        if chunk is None:
            raise StopAsyncIteration
        return chunk


class AudioSocketServer:
    def __init__(self, host: str, port: int, on_call):
        self.host = host
        self.port = port
        self.on_call = on_call
        self.server: asyncio.AbstractServer | None = None

    async def start(self) -> None:
        self.server = await asyncio.start_server(self._handle_connection, self.host, self.port)
        async with self.server:
            await self.server.serve_forever()

    async def _read_packet(self, reader: asyncio.StreamReader) -> tuple[int, bytes]:
        header = await reader.readexactly(3)
        packet_type, length = struct.unpack(">BH", header)
        payload = await reader.readexactly(length) if length else b""
        return packet_type, payload

    async def _handle_connection(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        stream = None
        call_task = None
        try:
            packet_type, payload = await self._read_packet(reader)
            if packet_type != UUID:
                raise ValueError("AudioSocket connection did not start with UUID packet")

            call_id = payload.hex() if len(payload) == 16 else payload.decode("utf-8", errors="ignore")
            stream = AudioStream(reader, writer, call_id)
            call_task = asyncio.create_task(self.on_call(call_id, stream))

            while True:
                packet_type, payload = await self._read_packet(reader)
                if packet_type == AUDIO:
                    await stream.queue.put(payload)
                elif packet_type in (HANGUP, ERROR):
                    break
        except (asyncio.IncompleteReadError, ConnectionResetError):
            pass
        except Exception as exc:
            print(f"AudioSocket error: {exc}")
        finally:
            if stream:
                await stream.queue.put(None)
            if call_task:
                await call_task
            if stream:
                await stream.close()
