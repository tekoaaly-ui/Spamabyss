from pathlib import Path

PROMPTS_DIR = Path(__file__).resolve().parent


def load_system_prompt(scam_type: str, credentials: dict | None = None, turn_count: int = 0) -> str:
    credentials = credentials or {}
    base = _read_prompt(PROMPTS_DIR / "base_persona.txt")
    specific = _read_prompt(PROMPTS_DIR / "scam_specific" / f"{scam_type}.txt")
    if not specific:
        specific = _read_prompt(PROMPTS_DIR / "scam_specific" / "unknown.txt")

    phase = "INICIAL"
    if turn_count >= 12:
        phase = "AVANZADA"
    elif turn_count >= 5:
        phase = "MEDIA"

    credential_block = "\n".join(
        f"{key}: {value}" for key, value in credentials.items() if value
    )

    return "\n\n".join([
        base,
        specific,
        f"FASE ACTUAL: {phase}",
        f"CREDENCIALES DISPONIBLES:\n{credential_block}",
        (
            "INSTRUCCION CRITICA: Responde SIEMPRE en espanol. SIEMPRE en primera "
            "persona como Don Sebastian. NUNCA rompas el personaje. Responde con "
            "4-6 oraciones minimo incluyendo divagaciones y pausas verbales."
        )
    ])


def _read_prompt(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8").strip()
    except FileNotFoundError:
        return ""
