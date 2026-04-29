import asyncio
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from orchestrator.intelligence_extractor import IntelligenceExtractor


class IntelligenceExtractorTest(unittest.TestCase):
    def test_extracts_wallets_and_phone(self):
        async def run():
            extractor = IntelligenceExtractor()
            text = (
                "Send it to 0x742d35Cc6634C0532925a3b844Bc454e4438f44e "
                "or call +1 202 555 1234."
            )
            findings = await extractor.analyze("call-1", text)
            kinds = {finding["kind"] for finding in findings}
            self.assertIn("ethereum_wallet", kinds)
            self.assertIn("phone_callback", kinds)

        asyncio.run(run())

    def test_deduplicates(self):
        async def run():
            extractor = IntelligenceExtractor()
            text = "Use wallet 0x742d35Cc6634C0532925a3b844Bc454e4438f44e"
            first = await extractor.analyze("call-1", text)
            second = await extractor.analyze("call-1", text)
            self.assertEqual(len(first), 1)
            self.assertEqual(len(second), 0)

        asyncio.run(run())


if __name__ == "__main__":
    unittest.main()
