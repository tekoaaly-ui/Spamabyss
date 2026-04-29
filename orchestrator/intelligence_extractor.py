import os
import re

import aiohttp


PATTERNS = {
    "bitcoin_wallet": re.compile(r"\b(?:bc1|[13])[a-zA-HJ-NP-Z0-9]{25,62}\b"),
    "ethereum_wallet": re.compile(r"\b0x[a-fA-F0-9]{40}\b"),
    "iban": re.compile(r"\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b"),
    "phone_callback": re.compile(r"\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b"),
    "gift_card_code": re.compile(r"\b[A-Z0-9]{4}[-\s]?[A-Z0-9]{4}[-\s]?[A-Z0-9]{4}[-\s]?[A-Z0-9]{4}\b")
}


class IntelligenceExtractor:
    def __init__(self, redis=None):
        self.redis = redis
        self.memory: set[tuple[str, str, str]] = set()

    async def analyze(self, call_id: str, text: str) -> list[dict[str, str]]:
        findings = []
        for kind, pattern in PATTERNS.items():
            for match in pattern.findall(text or ""):
                value = match.strip()
                dedupe_key = (call_id, kind, value)
                if await self._seen(call_id, kind, value):
                    continue
                self.memory.add(dedupe_key)
                finding = {"call_id": call_id, "kind": kind, "value": value}
                findings.append(finding)
                await self._store(finding)
                await self._notify(finding)
        return findings

    async def _seen(self, call_id: str, kind: str, value: str) -> bool:
        if self.redis:
            return bool(await self.redis.sismember(f"call:{call_id}:intel", f"{kind}:{value}"))
        return (call_id, kind, value) in self.memory

    async def _store(self, finding: dict[str, str]) -> None:
        if self.redis:
            await self.redis.sadd(
                f"call:{finding['call_id']}:intel",
                f"{finding['kind']}:{finding['value']}"
            )

    async def _notify(self, finding: dict[str, str]) -> None:
        token = os.getenv("TELEGRAM_BOT_TOKEN")
        chat_id = os.getenv("TELEGRAM_CHAT_ID")
        if not token or not chat_id:
            return

        text = (
            "Intel found\n"
            f"Call ID: {finding['call_id']}\n"
            f"Kind: {finding['kind']}\n"
            f"Value: {finding['value']}"
        )
        async with aiohttp.ClientSession() as session:
            await session.post(
                f"https://api.telegram.org/bot{token}/sendMessage",
                json={"chat_id": chat_id, "text": text},
                timeout=10
            )
