"""Subjects from a messy spreadsheet: read with a language model, checked by code, reviewed by the curator, then written to
the dataset version in the Knowledge Graph (see app/subjects_import.py)."""
import asyncio
import base64
import binascii
import logging
import re
import time
import uuid
from datetime import datetime, timezone
from typing import Optional

import httpx
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel

from .. import llm, subjects_import as si
from ..auth import get_current_user
from ..kg_client import KGError

log = logging.getLogger("curation_validator.subjects_import")
router = APIRouter(prefix="/api/subjects-import", tags=["subjects-import"])

UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.IGNORECASE)
MAX_FILE_BYTES = 6 * 1024 * 1024
TERMS_TTL = 600

# tests replace these to talk to a fake KG and a fake model
KG_TRANSPORT: Optional[httpx.AsyncBaseTransport] = None
LLM_TRANSPORT: Optional[httpx.AsyncBaseTransport] = None

_JOBS: dict[str, dict] = {}
_TASKS: set = set()
_TERMS: dict[str, tuple[float, si.Terms]] = {}


def _client() -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=60, transport=KG_TRANSPORT)


def _who(user: dict) -> str:
    return user.get("email") or user.get("name") or user.get("sub") or ""


async def terms_for(user: dict) -> si.Terms:
    key = _who(user)
    hit = _TERMS.get(key)
    if hit and time.time() - hit[0] < TERMS_TTL:
        return hit[1]
    try:
        async with _client() as client:
            terms = await si.load_terms(client, user["kg_access_token"])
    except KGError as exc:
        raise HTTPException(status_code=exc.status if exc.status in (401, 403) else 502, detail=str(exc))
    _TERMS[key] = (time.time(), terms)
    return terms


class ExtractRequest(BaseModel):
    filename: str
    content_base64: str
    sheet: Optional[str] = None
    model: Optional[str] = None
    wishes: Optional[str] = None


class ReviseRequest(BaseModel):
    job: str
    records: list[dict]
    request: str
    model: Optional[str] = None


class AnnotatedRequest(BaseModel):
    job: str
    records: list[dict]
    make_groups: bool = True


class RecordsRequest(BaseModel):
    dataset_version_uuid: str
    records: list[dict]
    plan_hash: Optional[str] = None
    make_groups: bool = True


def _check_uuid(value: str) -> str:
    v = (value or "").strip().lower()
    if not UUID.match(v):
        raise HTTPException(status_code=422, detail="The dataset version UUID is not valid.")
    return v


@router.get("/terms")
async def terms(user=Depends(get_current_user)):
    t = await terms_for(user)
    return {kind: [x["name"] for x in items] for kind, items in t.lists.items() if kind not in ("unit",)}


async def _job(job_id: str, rows: list[list[str]], user: dict, model: Optional[str], wishes: Optional[str] = None) -> None:
    job = _JOBS[job_id]
    try:
        t = await terms_for(user)

        def progress(done, total):
            job["progress"] = {"done": done, "total": total}
        result = await si.extract(rows, t, model=model, progress=progress, transport=LLM_TRANSPORT, wishes=wishes)
        result["records"] = si.review(result["records"], t)
        job.update(status="done", result=result)
    except (llm.LLMError, si.ImportError_) as exc:
        job.update(status="error", error=str(exc), error_kind=getattr(exc, "kind", ""))
    except HTTPException as exc:
        job.update(status="error", error=str(exc.detail))
    except Exception as exc:  # noqa: BLE001 - whatever went wrong must reach the curator
        log.exception("subjects import extraction failed")
        job.update(status="error", error=f"The reading failed unexpectedly ({type(exc).__name__}: {exc}).")
    finally:
        job["finished_at"] = datetime.now(timezone.utc).isoformat()


@router.post("/extract")
async def start_extract(body: ExtractRequest, user=Depends(get_current_user)):
    if not llm.available():
        raise HTTPException(status_code=503, detail="No language model is configured for this deployment.")
    try:
        llm.resolve(body.model)
    except llm.LLMError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    try:
        data = base64.b64decode(body.content_base64, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(status_code=422, detail="The file was not received correctly.")
    if len(data) > MAX_FILE_BYTES:
        raise HTTPException(status_code=413, detail="The file is larger than 6 MB.")
    try:
        sheets = si.read_sheets(data, body.filename)
    except si.ImportError_ as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    chosen = next((s for s in sheets if s["name"] == body.sheet), None) or max(sheets, key=lambda s: len(s["rows"]))
    if len(chosen["rows"]) > si.MAX_ROWS:
        raise HTTPException(status_code=422, detail=f"The sheet has {len(chosen['rows'])} rows; at most {si.MAX_ROWS} can be read at once. Split the file.")
    job_id = str(uuid.uuid4())
    _JOBS[job_id] = {"status": "running", "owner": _who(user), "progress": {"done": 0, "total": -(-len(chosen["rows"]) // si.CHUNK_ROWS)},
                     "sheet": chosen["name"], "sheets": [s["name"] for s in sheets], "rows": len(chosen["rows"]),
                     "filename": body.filename, "started_at": datetime.now(timezone.utc).isoformat(), "source_rows": chosen["rows"]}
    task = asyncio.create_task(_job(job_id, chosen["rows"], user, body.model, body.wishes))
    _TASKS.add(task)
    task.add_done_callback(_TASKS.discard)
    return {"job": job_id, **_view(job_id)}


async def _revise_job(job_id: str, rows, records, request, user, model) -> None:
    job = _JOBS[job_id]
    try:
        t = await terms_for(user)

        def progress(done, total):
            job["progress"] = {"done": done, "total": total}
        result = await si.revise(rows, records, request, t, model=model, progress=progress, transport=LLM_TRANSPORT)
        result["records"] = si.review(result["records"], t)
        job.update(status="done", result=result)
    except (llm.LLMError, si.ImportError_) as exc:
        job.update(status="error", error=str(exc), error_kind=getattr(exc, "kind", ""))
    except HTTPException as exc:
        job.update(status="error", error=str(exc.detail))
    except Exception as exc:  # noqa: BLE001
        log.exception("subjects import revision failed")
        job.update(status="error", error=f"The correction failed unexpectedly ({type(exc).__name__}: {exc}).")
    finally:
        job["finished_at"] = datetime.now(timezone.utc).isoformat()


def _own_job(job_id: str, user: dict) -> dict:
    j = _JOBS.get(job_id)
    if not j or j["owner"] != _who(user):
        raise HTTPException(status_code=404, detail="This reading is not known (the server may have restarted). Upload the file again.")
    return j


@router.post("/revise")
async def start_revise(body: ReviseRequest, user=Depends(get_current_user)):
    """The curator tells the model what to change in the table; the answer is checked by the same code as the first reading."""
    src = _own_job(body.job, user)
    if not (body.request or "").strip():
        raise HTTPException(status_code=422, detail="Write what the model should change.")
    try:
        llm.resolve(body.model)
    except llm.LLMError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    job_id = str(uuid.uuid4())
    _JOBS[job_id] = {"status": "running", "owner": _who(user), "progress": {"done": 0, "total": -(-len(body.records) // si.CHUNK_ROWS)},
                     "sheet": src["sheet"], "sheets": src["sheets"], "rows": src["rows"], "filename": src["filename"],
                     "started_at": datetime.now(timezone.utc).isoformat(), "source_rows": src["source_rows"]}
    task = asyncio.create_task(_revise_job(job_id, src["source_rows"], body.records, body.request, user, body.model))
    _TASKS.add(task)
    task.add_done_callback(_TASKS.discard)
    return {"job": job_id, **_view(job_id)}


@router.post("/annotated")
async def annotated(body: AnnotatedRequest, user=Depends(get_current_user)):
    """The curator's own file with the rows marked red, yellow or green and the reasons in a last column."""
    src = _own_job(body.job, user)
    t = await terms_for(user)
    reviewed = si.review(body.records, t)
    _, _, problem_rows = si.consolidate_detailed(reviewed, body.make_groups)
    data = si.annotated_workbook(src["source_rows"], reviewed, problem_rows)
    return Response(content=data, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": 'attachment; filename="subjects_checked.xlsx"'})


def _view(job_id: str) -> dict:
    j = _JOBS[job_id]
    return {k: j.get(k) for k in ("status", "error", "error_kind", "progress", "sheet", "sheets", "rows", "filename", "result")}


@router.get("/extract/{job_id}")
async def extract_status(job_id: str, user=Depends(get_current_user)):
    j = _JOBS.get(job_id)
    if not j or j["owner"] != _who(user):
        raise HTTPException(status_code=404, detail="This reading is not known (the server may have restarted). Upload the file again.")
    return _view(job_id)


async def _plan(body: RecordsRequest, user: dict):
    dsv_id = _check_uuid(body.dataset_version_uuid)
    t = await terms_for(user)
    try:
        async with _client() as client:
            plan, new, dsv = await si.make_plan(client, dsv_id, user["kg_access_token"], body.records, t, body.make_groups)
    except KGError as exc:
        raise HTTPException(status_code=exc.status if exc.status in (401, 403, 404) else 502, detail=str(exc))
    except si.ImportError_ as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    return dsv_id, t, plan, new, dsv


@router.post("/plan")
async def plan(body: RecordsRequest, user=Depends(get_current_user)):
    """What would be written. Nothing is written."""
    _, _, p, _, _ = await _plan(body, user)
    return p


@router.post("/apply")
async def apply(body: RecordsRequest, user=Depends(get_current_user)):
    dsv_id, t, p, new, dsv = await _plan(body, user)
    if body.plan_hash != p["plan_hash"]:
        raise HTTPException(status_code=409, detail="What would be written has changed since you looked at the plan. Check the plan again.")
    if not new["subjects"]:
        raise HTTPException(status_code=422, detail="There is nothing to write: no subject is left after the checks.")
    if p["needs_attention"]:
        raise HTTPException(status_code=422, detail="Some included rows still miss a required value or have a value without a unit. Fix them or take the rows out.")
    try:
        async with _client() as client:
            result = await si.apply_plan(client, dsv_id, user["kg_access_token"], new, t, dsv)
    except KGError as exc:
        log.warning("subjects import into %s stopped: %s", dsv_id, exc)
        raise HTTPException(status_code=exc.status if exc.status in (401, 403) else 502,
                            detail=f"{exc} Nothing is lost: run the import again with the same table and it continues where it stopped.")
    log.info("subjects import into %s by %s: %s", dsv_id, _who(user), result)
    return {**result, "subjects": [s["label"] for s in new["subjects"]], "groups": [g["label"] for g in new["groups"]]}
