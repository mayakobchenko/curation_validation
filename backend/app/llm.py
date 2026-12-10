"""Language models behind the review of the data descriptor: any service that speaks the OpenAI chat-completions
protocol (the usual shape of university-hosted models), configured with LLM_* settings.

One or several models can be offered. Each has a data class: UiO issues one key for the models approved up to yellow
data (LLM_API_KEY) and a separate key for the models approved for red (confidential) data (LLM_API_KEY_RED). A model
is offered only when its key is present."""
from __future__ import annotations

import json
from typing import Optional

import httpx

from .config import settings


class LLMError(Exception):
    def __init__(self, message: str, kind: str = ""):
        super().__init__(message)
        self.kind = kind          # "quota": the model's quota or rate limit is reached (the page offers another model)


def _entries() -> list[dict]:
    raw = (settings.LLM_MODELS or "").strip()
    if raw:
        try:
            listed = json.loads(raw)
        except ValueError:
            raise LLMError("LLM_MODELS is not valid JSON.")
        if not isinstance(listed, list):
            raise LLMError("LLM_MODELS must be a JSON list.")
    elif settings.LLM_MODEL:
        listed = [{"id": settings.LLM_MODEL, "label": settings.LLM_LABEL, "data_class": "yellow"}]
    else:
        listed = []
    out = []
    for m in listed:
        if not isinstance(m, dict) or not m.get("id"):
            continue
        data_class = "red" if str(m.get("data_class") or m.get("dataClass") or "yellow").lower() == "red" else "yellow"
        out.append({
            "id": str(m["id"]), "label": str(m.get("label") or m["id"]), "data_class": data_class,
            "images": bool(m.get("images")),          # the model accepts pictures (informational: the review sends text only)
            "base_url": str(m.get("base_url") or m.get("baseUrl") or settings.LLM_BASE_URL),
            "max_tokens": int(m.get("max_tokens") or m.get("maxTokens") or settings.LLM_MAX_TOKENS),
            "max_tokens_param": str(m.get("max_tokens_param") or m.get("maxTokensParam") or settings.LLM_MAX_TOKENS_PARAM),
        })
    return out


def _key(entry: dict) -> str:
    return settings.LLM_API_KEY_RED if entry["data_class"] == "red" else settings.LLM_API_KEY


def _usable(entry: dict) -> bool:
    return bool(entry["base_url"] and _key(entry))


def models() -> list[dict]:
    """What the page may offer: id, label, data class, and whether the deployment has the key for it."""
    try:
        return [{"id": e["id"], "label": e["label"], "data_class": e["data_class"], "images": e["images"], "available": _usable(e)} for e in _entries()]
    except LLMError:
        return []


def available() -> bool:
    return any(m["available"] for m in models())


def resolve(model_id: Optional[str] = None) -> dict:
    """The model to use: the one asked for, or the default. Raises when it is unknown or has no key."""
    entries = _entries()
    if model_id:
        for e in entries:
            if e["id"] == model_id:
                if not _usable(e):
                    raise LLMError(f"The {e['data_class']}-data key for {e['label']} is not configured on this deployment.")
                return e
        raise LLMError("That model is not offered by this deployment.")
    usable = [e for e in entries if _usable(e)]
    if not usable:
        raise LLMError("No language model is configured (LLM_BASE_URL, LLM_API_KEY and LLM_MODEL).")
    preferred = [e for e in usable if e["id"] == settings.LLM_DEFAULT_MODEL]
    return (preferred or usable)[0]


def info() -> dict:
    listed = models()
    default = ""
    if available():
        default = resolve()["id"]
    first = next((m for m in listed if m["id"] == default), None)
    # label / model describe the default, as before there were several models
    return {"available": bool(default), "models": listed, "default": default,
            "label": first["label"] if first else settings.LLM_LABEL, "model": default}


async def chat(system: str, user: str, transport: Optional[httpx.AsyncBaseTransport] = None,
               model: Optional[str] = None) -> tuple[str, dict]:
    """One request, one answer. -> (text, {"input_tokens", "output_tokens", "stop_reason", "max_tokens", "max_tokens_param"})"""
    entry = resolve(model)
    base = entry["base_url"].rstrip("/")
    url = base if base.endswith("/chat/completions") else f"{base}/chat/completions"
    headers = {"Authorization": f"Bearer {_key(entry)}", "Content-Type": "application/json"}
    if settings.LLM_EXTRA_HEADERS:
        try:
            headers.update(json.loads(settings.LLM_EXTRA_HEADERS))
        except ValueError:
            raise LLMError("LLM_EXTRA_HEADERS is not a JSON object.")
    body = {
        "model": entry["id"],
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
        entry["max_tokens_param"]: entry["max_tokens"],
    }
    try:
        async with httpx.AsyncClient(timeout=settings.LLM_TIMEOUT, transport=transport) as client:
            resp = await client.post(url, headers=headers, json=body)
    except httpx.HTTPError as exc:
        raise LLMError(f"The language model service could not be reached ({exc}).")
    if resp.status_code in (401, 403):
        raise LLMError(f"The language model service did not accept the API key for {entry['label']} "
                       f"({entry['data_class']} data). Check that the key matches the model's data class.")
    if resp.status_code == 429:
        raise LLMError(f"The quota of {entry['label']} is used up or the service is busy (429).", kind="quota")
    if resp.status_code != 200:
        raise LLMError(f"The language model service answered {resp.status_code}: {resp.text[:200]}")
    data = resp.json()
    try:
        choice = data["choices"][0]
        text = choice["message"].get("content") or ""
    except (KeyError, IndexError, TypeError):
        raise LLMError("The language model service gave an answer in an unknown format.")
    usage = data.get("usage") or {}
    return text, {"input_tokens": usage.get("prompt_tokens"), "output_tokens": usage.get("completion_tokens"),
                  "stop_reason": choice.get("finish_reason"), "max_tokens": entry["max_tokens"],
                  "max_tokens_param": entry["max_tokens_param"], "model": entry}
