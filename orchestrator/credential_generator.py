import random
import string


class CredentialGenerator:
    def __init__(self, redis=None):
        self.redis = redis
        self.memory: dict[str, str] = {}

    async def _get_or_set(self, key: str, factory) -> str:
        if self.redis:
            value = await self.redis.get(key)
            if value:
                return value.decode() if isinstance(value, bytes) else value

        value = factory()
        if self.redis:
            await self.redis.set(key, value, ex=3600)
        else:
            self.memory[key] = value
        return value

    async def get_email(self, call_id: str) -> str:
        return await self._get_or_set(
            f"session:{call_id}:email",
            lambda: "sebastian.garcia_martinez1987@old-vintage-inbox-2005.org"
        )

    async def get_password(self, call_id: str, length: int = 120) -> str:
        alphabet = string.ascii_letters + string.digits + "!@#$%^&*()_+-=[]{}"
        ambiguous = "0O1lI"

        def build() -> str:
            chars = [random.choice(ambiguous) for _ in range(12)]
            chars.extend(random.choice(alphabet) for _ in range(max(0, length - len(chars))))
            random.shuffle(chars)
            return "".join(chars[:length])

        return await self._get_or_set(f"session:{call_id}:password", build)

    async def get_otp(self, call_id: str) -> str:
        return await self._get_or_set(
            f"session:{call_id}:otp",
            lambda: "".join(random.choice(string.digits) for _ in range(6))
        )

    async def credentials(self, call_id: str) -> dict[str, str]:
        return {
            "email": await self.get_email(call_id),
            "password": await self.get_password(call_id),
            "otp": await self.get_otp(call_id)
        }
