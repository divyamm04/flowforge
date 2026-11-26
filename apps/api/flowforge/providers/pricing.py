"""Approximate prices in rupees per million tokens. Free tiers and local models cost ₹0, but their
tokens are still counted and shown. Unknown models also show ₹0, so treat cost as an estimate."""

from flowforge.providers.base import Usage

USD_TO_INR = 85.0

# (provider, model) -> (input, output) in USD per million tokens. Groq, Gemini and Ollama are
# used on free tiers here, so they are absent and cost nothing.
_USD_PER_MILLION: dict[tuple[str, str], tuple[float, float]] = {}


def cost_inr(provider: str, model: str, usage: Usage) -> float:
    rates = _USD_PER_MILLION.get((provider, model))
    if rates is None:
        return 0.0
    usd = (usage.input_tokens * rates[0] + usage.output_tokens * rates[1]) / 1_000_000
    return usd * USD_TO_INR


def estimate_tokens(text: str) -> int:
    """Rough count for providers that do not report usage: about four characters per token."""
    return max(1, round(len(text) / 4)) if text else 0
