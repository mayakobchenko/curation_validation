import asyncio
import time
import logging
import re
from datetime import date, datetime, timezone

import uuid
from typing import Optional

from urllib.parse import quote

from fastapi import APIRouter, Depends, Request, HTTPException, Response
from pydantic import BaseModel

from ..auth import get_current_user
from ..models import ValidationRun, new_validation_run
from .. import storage, checks, kg_client, export, drive_client, bucket_client, descriptor, compare, llm, llm_review

log = logging.getLogger("curation_validator")
router = APIRouter(prefix="/api/validations", tags=["validations"])
info_router = APIRouter(prefix="/api", tags=["validations"])

UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.IGNORECASE)
# what the secondary curator edits; everything else on a run is written by the server
EDITABLE = ("dataset_info", "secondary_curator_info", "data_descriptor_checks", "structure_checks",
            "kge_metadata_checks", "file_repository_checks")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _first(value):
    return value[0] if isinstance(value, list) and value else value


async def _fetch_drive(run: ValidationRun, token: str) -> None:
    result = await drive_client.fetch_drive_sources(token, run.dataset_info.dataset_version_uuid)
    status = {"ok": result["error"] is None, "error": result["error"], "code": result["code"], "fetched_at": _now(),
              "library": result["library"], "files": result["files"],
              "descriptor": (result["descriptor"] or {}).get("name"), "draft": bool(result["draft"])}
    run.descriptor, run.draft = None, None
    if result["descriptor"]:
        if run.id:
            storage.save_descriptor_file(run.id, result["descriptor"]["bytes"])
        try:
            text = await asyncio.to_thread(descriptor.descriptor_text, result["descriptor"]["bytes"], result["descriptor"]["name"])
            run.descriptor = {"name": result["descriptor"]["name"], "text": text, "has_file": bool(run.id)}
        except Exception as exc:  # a file Word cannot be read from must not stop the validation
            status["descriptor_error"] = f"The data descriptor {result['descriptor']['name']} could not be read: {exc}"
    if result["draft"]:
        parsed, err = compare.parse_draft(result["draft"]["text"])
        run.draft = parsed
        if err:
            status["draft_error"] = err
    run.sources["drive"] = status


async def _fetch_bucket(run: ValidationRun, token: str) -> None:
    result = await bucket_client.fetch_bucket(token, run.dataset_info.dataset_version_uuid)
    run.bucket = result
    run.sources["bucket"] = {"ok": result["error"] is None, "error": result["error"], "code": result["code"], "fetched_at": _now(),
                             "bucket": result["bucket"], "files": (result["summary"] or {}).get("files"),
                             "notes": (["The bucket is big: only the first part of the file list was read, so file counts and the checks on file names are partial."]
                                       if (result["summary"] or {}).get("truncated") else [])}


async def _fetch_kg(run: ValidationRun, token: str) -> None:
    try:
        run.kg_snapshot = await kg_client.pull_dataset_version_bundle(run.dataset_info.dataset_version_uuid, token)
    except kg_client.KGError as exc:
        log.warning("KG fetch of %s failed (HTTP %s): %s", run.dataset_info.dataset_version_uuid, exc.status, exc)
        run.sources["kg"] = {"ok": False, "error": str(exc), "fetched_at": _now()}
        raise HTTPException(status_code=exc.status if exc.status in (401, 403, 404) else 422, detail=f"Could not pull KG data: {exc}")
    snap = run.kg_snapshot
    dsv, ds = snap["datasetVersion"], snap.get("dataset") or {}
    info = run.dataset_info
    info.dataset_title = dsv.get("fullName") or ds.get("fullName") or info.dataset_title
    info.dataset_uuid = ds.get("id", "")
    info.version_identifier = str(dsv.get("versionIdentifier") or "")
    run.sources["kg"] = {"ok": True, "error": None, "fetched_at": _now(), "space": snap["space"],
                         "subjects": len(snap["subjects"]), "subject_groups": len(snap["subjectGroups"]),
                         "tissue_samples": len(snap["tissueSamples"]), "tissue_sample_collections": len(snap["tissueSampleCollections"]),
                         "people": len(snap["people"]), "notes": snap.get("notes", [])}


def _compare(run: ValidationRun) -> None:
    snap = run.kg_snapshot or {}
    result = {"draft": None, "bucket": []}
    if run.draft:
        result["draft"] = compare.compare_draft_with_kg(run.draft, snap)
    result["bucket"] = compare.bucket_vs_metadata((run.bucket or {}).get("summary"), snap, run.draft)
    run.comparison = result


SOURCE_TIMEOUT = 30   # seconds: a source that is slower is reported as an error, it does not stop the whole validation
REFRESH_BUDGET = 40   # seconds for the whole fetch: the proxy in front of the app cuts a request at about 50 s, so we answer before that


async def _timed(name: str, run: ValidationRun, coro, started_at: Optional[float] = None) -> None:
    """One source (Collab drive, bucket): timed, logged and never fatal for the whole validation."""
    started = time.monotonic()
    limit = SOURCE_TIMEOUT
    if started_at is not None:   # what is left of the whole budget after the KG pull, but never less than a few seconds
        limit = min(SOURCE_TIMEOUT, max(3.0, REFRESH_BUDGET - (started - started_at)))
    log.info("%s: fetching for %s (at most %.0f s)", name, run.dataset_info.dataset_version_uuid, limit)
    try:
        await asyncio.wait_for(coro, limit)
        log.info("%s: done in %.1f s (%s)", name, time.monotonic() - started, run.sources.get(name, {}))
    except asyncio.TimeoutError:
        log.warning("%s: no answer after %.0f s", name, limit)
        run.sources[name] = {"ok": False, "error": f"The {name} did not answer within {limit:.0f} seconds.", "code": "TIMEOUT", "fetched_at": _now()}
    except Exception as exc:  # noqa: BLE001 - one broken source must not hide the others
        log.exception("%s: failed unexpectedly", name)
        run.sources[name] = {"ok": False, "error": f"The {name} could not be read: {type(exc).__name__}: {exc}", "code": "ERROR", "fetched_at": _now()}


async def refresh_all(run: ValidationRun, token: str) -> None:
    """Pulls the KG, the Collab drive (data descriptor, metadata draft) and the bucket, compares them and runs the checks."""
    log.info("refreshing %s for the dataset version %s", run.id, run.dataset_info.dataset_version_uuid)
    started = time.monotonic()
    await _fetch_kg(run, token)
    await asyncio.gather(_timed("drive", run, _fetch_drive(run, token), started), _timed("bucket", run, _fetch_bucket(run, token), started))
    try:
        _compare(run)
        await checks.run_mechanical_checks(run)
    except Exception as exc:  # noqa: BLE001
        log.exception("comparison or checks of %s failed", run.id)
        raise HTTPException(status_code=500, detail=f"The data was fetched but the comparison or the checks failed: {type(exc).__name__}: {exc}")
    log.info("refresh of %s finished in %.1f s", run.id, time.monotonic() - started)


@router.get("")
async def list_runs(user=Depends(get_current_user)):
    return [_summary(r) for r in storage.list_all()]


def _summary(run: ValidationRun) -> dict:
    """A run for the dashboard list: without the fetched documents."""
    return run.model_dump(exclude={"kg_snapshot", "descriptor", "draft", "bucket", "comparison", "llm_review"})


@router.post("")
async def start_run(request: Request, user=Depends(get_current_user)):
    """
    Starts a validation for a DatasetVersion UUID (and the GitLab issue of the curation). Everything else is fetched:
    the title, version, dataset, persons, ORCIDs, subjects, groups, tissue samples and collections from the KG; the data
    descriptor and the metadata draft from the Collab drive; the file names of the bucket. The mechanical checks then
    pre-fill what can safely be pre-filled, and the draft is saved.
    """
    body = await request.json()
    dsv_uuid = str(body.get("dataset_version_uuid", "")).strip().lower()
    if not UUID.match(dsv_uuid):
        raise HTTPException(status_code=400, detail="dataset_version_uuid must be a dataset version UUID")

    run = new_validation_run(dsv_uuid)
    run.id = str(uuid.uuid4())      # known before the fetch, which stores the descriptor file under it
    run.dataset_info.gitlab_issue_url = str(body.get("gitlab_issue_url", "")).strip()
    run.dataset_info.primary_curator_name = str(body.get("primary_curator_name", "")).strip()
    run.secondary_curator_info.secondary_curator_name = user.get("name") or ""
    run.secondary_curator_info.validation_date = date.today().isoformat()

    await refresh_all(run, user["kg_access_token"])
    storage.create(run, created_by=user.get("email") or user.get("name") or "unknown")
    return run.model_dump()


@router.get("/{run_id}")
async def get_run(run_id: str, user=Depends(get_current_user)):
    try:
        return storage.load(run_id).model_dump()
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Validation run not found")


@router.put("/{run_id}")
async def update_run(run_id: str, request: Request, user=Depends(get_current_user)):
    """Saves the secondary curator's edits (answers/comments). Only the fields a curator edits are taken from the
    request; fetched data and AI suggestions are never overwritten by a copy held in the browser."""
    try:
        existing = storage.load(run_id)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Validation run not found")
    body = await request.json()
    merged = existing.model_dump()
    for key in EDITABLE:
        if key in body:
            merged[key] = body[key]
    updated = ValidationRun.model_validate({**merged, "id": run_id})
    # the automatic suggestions belong to the server too
    for group in ("data_descriptor_checks", "structure_checks", "file_repository_checks"):
        _keep_auto(getattr(existing, group).items, getattr(updated, group).items)
    for group in ("dataset_and_version", "subjects", "tissue_samples", "project"):
        _keep_auto(getattr(existing.kge_metadata_checks, group), getattr(updated.kge_metadata_checks, group))
    storage.save(updated)
    return updated.model_dump()


def _keep_auto(old, new) -> None:
    by_label = {i.label: i for i in old}
    for item in new:
        src = by_label.get(item.label)
        if src:
            item.auto_result, item.auto_note = src.auto_result, src.auto_note


@router.post("/{run_id}/refresh-sources")
@router.post("/{run_id}/refresh-checks")
async def refresh_sources(run_id: str, user=Depends(get_current_user)):
    """Fetches the KG, the Collab drive and the bucket again and re-runs the checks, without touching the curator's
    own answers and comments: useful when the primary curator fixes something mid-review."""
    run = storage.load(run_id)
    await refresh_all(run, user["kg_access_token"])
    storage.save(run)
    return run.model_dump()


# The model can take minutes, longer than a browser request or the proxy in front of the app will wait. So the review
# runs in the background: the POST starts it and answers at once, the page asks for its status until it is done.
# One process serves the app, so the job table lives in memory (a restart loses a running job; the page shows "idle").
_JOBS: dict[str, dict] = {}
_TASKS: set = set()


class LlmReviewRequest(BaseModel):
    model: Optional[str] = None            # id of one of the offered models; empty: the deployment's default


def _job_view(run_id: str) -> dict:
    job = _JOBS.get(run_id)
    if not job:
        return {"status": "idle"}
    return {k: job.get(k) for k in ("status", "error", "error_kind", "started_at", "finished_at", "model")}


async def _review_job(run_id: str) -> None:
    job = _JOBS[run_id]
    try:
        run = storage.load(run_id)
        result = await llm_review.review((run.descriptor or {}).get("text", ""), run.kg_snapshot or {},
                                         run.comparison and run.comparison.get("draft"), run.bucket,
                                         model=job.get("model"))
        result["requested_by"] = job.get("requested_by", "")
        run = storage.load(run_id)          # the curator may have answered items meanwhile: write on the newest copy
        run.llm_review = result
        checks.apply_source_checks(run)
        storage.save(run)
        job["status"] = "done"
    except llm.LLMError as exc:
        log.warning("AI review of %s failed: %s", run_id, exc)
        job.update(status="error", error=str(exc), error_kind=exc.kind)
    except Exception as exc:  # noqa: BLE001 - whatever went wrong must reach the curator, not vanish in a task
        log.exception("AI review of %s failed unexpectedly", run_id)
        job.update(status="error", error=f"The review failed unexpectedly ({type(exc).__name__}: {exc}).")
    else:
        log.info("AI review of %s finished", run_id)
    finally:
        job["finished_at"] = _now()


@router.post("/{run_id}/llm-review")
async def run_llm_review(run_id: str, payload: Optional[LlmReviewRequest] = None, user=Depends(get_current_user)):
    """Starts the language model's reading of the data descriptor against the KG metadata and the bucket and answers
    at once; follow it with GET .../llm-review. The result is a set of suggestions; the curator's answers are not
    changed."""
    run = storage.load(run_id)
    if not llm.available():
        raise HTTPException(status_code=503, detail="No language model is configured for this deployment.")
    try:
        chosen = llm.resolve(payload.model if payload else None)     # unknown model, or no key for its data class
    except llm.LLMError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    if not (run.descriptor or {}).get("text", "").strip():
        raise HTTPException(status_code=422, detail="There is no data descriptor text to review. Fetch the data descriptor from the Collab drive first.")
    if _JOBS.get(run_id, {}).get("status") != "running":
        _JOBS[run_id] = {"status": "running", "error": None, "started_at": _now(), "finished_at": None,
                         "model": chosen["id"], "requested_by": user.get("email") or user.get("name") or ""}
        task = asyncio.create_task(_review_job(run_id))
        _TASKS.add(task)
        task.add_done_callback(_TASKS.discard)
    return _job_view(run_id)


@router.get("/{run_id}/llm-review")
async def llm_review_status(run_id: str, user=Depends(get_current_user)):
    storage.load(run_id)
    return _job_view(run_id)


@router.get("/{run_id}/descriptor-file")
async def descriptor_file(run_id: str, user=Depends(get_current_user)):
    """The data descriptor as fetched from the Collab drive (the original Word file)."""
    try:
        run = storage.load(run_id)
        data = storage.load_descriptor_file(run_id)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="No data descriptor has been fetched for this validation yet. Use 'Fetch again'.")
    name = (run.descriptor or {}).get("name") or "data_descriptor.docx"
    return Response(content=data, media_type="application/octet-stream",
                    headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}"})


@router.post("/{run_id}/submit")
async def submit_run(run_id: str, user=Depends(get_current_user)):
    run = storage.load(run_id)
    run.status = "submitted"
    storage.save(run)
    return run.model_dump()


@router.delete("/{run_id}")
async def delete_run(run_id: str, user=Depends(get_current_user)):
    """Deletes a validation for good (the page asks the curator to download a copy first)."""
    try:
        storage.delete(run_id)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Validation run not found")
    _JOBS.pop(run_id, None)
    return {"ok": True}


@router.post("/{run_id}/reopen")
async def reopen_run(run_id: str, user=Depends(get_current_user)):
    run = storage.load(run_id)
    run.status = "draft"
    storage.save(run)
    return run.model_dump()


@info_router.get("/llm")
async def llm_info(user=Depends(get_current_user)):
    return llm.info()
