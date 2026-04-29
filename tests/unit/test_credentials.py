import asyncio
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from orchestrator.credential_generator import CredentialGenerator


class CredentialGeneratorTest(unittest.TestCase):
    def test_email_password_and_otp(self):
        async def run():
            generator = CredentialGenerator()
            email = await generator.get_email("call-1")
            password = await generator.get_password("call-1")
            otp = await generator.get_otp("call-1")

            self.assertGreater(len(email), 20)
            self.assertEqual(len(password), 120)
            self.assertRegex(password, r"[0O1lI]")
            self.assertRegex(otp, r"^\d{6}$")

        asyncio.run(run())


if __name__ == "__main__":
    unittest.main()
