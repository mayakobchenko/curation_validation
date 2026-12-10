import httpx
import time
import json

from fastapi.testclient import TestClient

from app import bucket_client, drive_client, kg_client
from app.config import settings
from app.main import app
from tests.fakes import DSV, kg_transport
from tests.test_sources import ANSWER, drive_transport, bucket_transport, llm_transport, make_docx
from app import llm, llm_review

import asyncio


def login() -> TestClient:
    client = TestClient(app, follow_redirects=False)
    client.get("/auth/dev-login")
    return client


def patch_sources(monkeypatch, draft=None, files=("data-descriptor_120b0d64a81c.doc", "metadata_wizard_draft.json")):
    real_kg, real_drive, real_bucket = kg_client.pull_dataset_version_bundle, drive_client.fetch_drive_sources, bucket_client.fetch_bucket

    async def kg(uuid, token, transport=None):
        return await real_kg(uuid, token, transport=kg_transport())

    async def drive(token, uuid, transport=None):
        return await real_drive(token, uuid, transport=drive_transport(list(files), draft=draft))

    async def bucket(token, uuid, transport=None):
        return await real_bucket(token, uuid, transport=bucket_transport(["LICENSE.pdf", "sub-01/a.nii.gz"]))

    monkeypatch.setattr(kg_client, "pull_dataset_version_bundle", kg)
    monkeypatch.setattr(drive_client, "fetch_drive_sources", drive)
    monkeypatch.setattr(bucket_client, "fetch_bucket", bucket)


def test_a_run_needs_only_the_dataset_version_and_the_gitlab_issue(monkeypatch):
    patch_sources(monkeypatch, draft={"dataset1": {"dataTitle": "Whole brain imaging v1"},
                                      "subjectMetadata": {"subjects": [{"subjectID": "FDG-PET_sub-01", "states": [{}]}]}})
    c = login()
    r = c.post("/api/validations", json={"dataset_version_uuid": DSV.upper(), "gitlab_issue_url": "https://gitlab.ebrains.eu/x/-/issues/1913"})
    assert r.status_code == 200, r.text
    run = r.json()
    info = run["dataset_info"]
    assert info["dataset_title"] == "Whole brain imaging v1" and info["version_identifier"] == "v1" and info["dataset_uuid"]
    assert info["gitlab_issue_url"].endswith("1913") and info["dataset_version_uuid"] == DSV
    assert run["secondary_curator_info"]["secondary_curator_name"] == "Dev Curator" and run["secondary_curator_info"]["validation_date"]
    assert run["sources"]["kg"]["subjects"] == 2 and run["sources"]["drive"]["descriptor"] == "data-descriptor_120b0d64a81c.doc"
    assert run["sources"]["bucket"]["files"] == 2 and run["descriptor"]["text"].startswith("Title")
    assert run["comparison"]["draft"]["counts"]["only_in_kg"] >= 1
    t3 = {i["label"]: i for i in run["data_descriptor_checks"]["items"]}
    assert t3["Data Descriptor present and uploaded"]["auto_result"] == "YES"         # in the drive; the bucket's PDF comes later
    t6 = {i["label"]: i for i in run["file_repository_checks"]["items"]}
    assert t6["Data Descriptor PDF uploaded"]["auto_result"] == "NA"                  # not an error at the validation stage
    t6 = {i["label"]: i for i in run["file_repository_checks"]["items"]}
    assert t6["Naming convention followed"]["auto_result"] == "YES"


def test_a_missing_drive_does_not_stop_the_validation(monkeypatch):
    real = drive_client.fetch_drive_sources
    patch_sources(monkeypatch)

    async def failing(token, uuid, transport=None):
        return await real(token, uuid, transport=drive_transport([], token_status=403))

    monkeypatch.setattr(drive_client, "fetch_drive_sources", failing)
    run = login().post("/api/validations", json={"dataset_version_uuid": DSV}).json()
    assert run["sources"]["kg"]["ok"] and not run["sources"]["drive"]["ok"] and "collab.drive" in run["sources"]["drive"]["error"]
    assert run["descriptor"] is None and run["kg_snapshot"]["subjects"]


def test_bad_uuid_and_unknown_dataset_are_refused(monkeypatch):
    c = login()
    assert c.post("/api/validations", json={"dataset_version_uuid": "not-a-uuid"}).status_code == 400
    monkeypatch.setattr(kg_client, "pull_dataset_version_bundle", lambda *a, **k: (_ for _ in ()).throw(kg_client.KGError("nope", 404)))

    async def boom(*a, **k):
        raise kg_client.KGError("The dataset version x was not found in the Knowledge Graph.", 404)

    monkeypatch.setattr(kg_client, "pull_dataset_version_bundle", boom)
    r = c.post("/api/validations", json={"dataset_version_uuid": DSV})
    assert r.status_code == 404 and "not found" in r.json()["detail"]


def test_saving_answers_keeps_fetched_data_and_suggestions(monkeypatch):
    patch_sources(monkeypatch)
    c = login()
    run = c.post("/api/validations", json={"dataset_version_uuid": DSV}).json()
    run["data_descriptor_checks"]["items"][0]["answer"] = "YES"
    run["descriptor"] = {"name": "tampered", "text": "tampered"}                     # a stale copy from the browser
    run["data_descriptor_checks"]["items"][0]["auto_result"] = "NA"
    saved = c.put(f"/api/validations/{run['id']}", json=run).json()
    assert saved["data_descriptor_checks"]["items"][0]["answer"] == "YES"
    assert saved["descriptor"]["name"] != "tampered"
    assert saved["data_descriptor_checks"]["items"][0]["auto_result"] != "NA"
    listed = c.get("/api/validations").json()
    assert listed[0]["id"] == run["id"] and "kg_snapshot" not in listed[0] and "descriptor" not in listed[0]


def test_llm_review_flow(monkeypatch):
    patch_sources(monkeypatch)
    c = login()
    run = c.post("/api/validations", json={"dataset_version_uuid": DSV}).json()
    assert c.get("/api/llm").json()["available"] is False
    assert c.post(f"/api/validations/{run['id']}/llm-review").status_code == 503
    monkeypatch.setattr(settings, "LLM_BASE_URL", "https://llm.example/v1")
    monkeypatch.setattr(settings, "LLM_API_KEY", "k")
    monkeypatch.setattr(settings, "LLM_MODEL", "m")
    real = llm_review.review

    async def review(text, snap, cmp, bucket, transport=None, model=None):
        return await real(text, snap, cmp, bucket, transport=llm_transport(ANSWER), model=model)

    monkeypatch.setattr(llm_review, "review", review)
    assert c.get("/api/llm").json()["available"] is True
    started = c.post(f"/api/validations/{run['id']}/llm-review")
    assert started.status_code == 200 and started.json()["status"] in ("running", "done")
    for _ in range(100):        # the review runs in the background; the page polls like this
        status = c.get(f"/api/validations/{run['id']}/llm-review").json()
        if status["status"] != "running":
            break
        time.sleep(0.05)
    assert status["status"] == "done", status
    done = c.get(f"/api/validations/{run['id']}").json()
    assert done["llm_review"]["findings"][0]["area"] == "Subjects"
    t3 = {i["label"]: i for i in done["data_descriptor_checks"]["items"]}
    m = t3["Data Descriptor matches the dataset content"]
    assert m["auto_result"] == "NO" and m["auto_note"].startswith("AI suggestion") and m["answer"] == "PENDING"   # a suggestion only
    assert "secret" not in json.dumps(done)


def test_llm_review_failure_is_reported(monkeypatch):
    patch_sources(monkeypatch)
    c = login()
    run = c.post("/api/validations", json={"dataset_version_uuid": DSV}).json()
    monkeypatch.setattr(settings, "LLM_BASE_URL", "https://llm.example/v1")
    monkeypatch.setattr(settings, "LLM_API_KEY", "k")
    monkeypatch.setattr(settings, "LLM_MODEL", "m")
    assert c.get(f"/api/validations/{run['id']}/llm-review").json() == {"status": "idle"}

    async def broken(text, snap, cmp, bucket, transport=None, model=None):
        raise llm.LLMError("The language model service answered 500: boom")

    monkeypatch.setattr(llm_review, "review", broken)
    c.post(f"/api/validations/{run['id']}/llm-review")
    for _ in range(100):
        status = c.get(f"/api/validations/{run['id']}/llm-review").json()
        if status["status"] != "running":
            break
        time.sleep(0.05)
    assert status["status"] == "error" and "boom" in status["error"]
    assert c.get(f"/api/validations/{run['id']}").json()["llm_review"] is None


MODELS = json.dumps([
    {"id": "yellow-a", "label": "Yellow A", "data_class": "yellow"},
    {"id": "red-a", "label": "Red A", "data_class": "red", "max_tokens": 9000, "max_tokens_param": "max_completion_tokens"},
])


def configure_models(monkeypatch, red_key="rk"):
    monkeypatch.setattr(settings, "LLM_BASE_URL", "https://llm.example/v1")
    monkeypatch.setattr(settings, "LLM_API_KEY", "yk")
    monkeypatch.setattr(settings, "LLM_API_KEY_RED", red_key)
    monkeypatch.setattr(settings, "LLM_MODELS", MODELS)
    monkeypatch.setattr(settings, "LLM_DEFAULT_MODEL", "")


def test_llm_info_lists_the_models_with_their_data_class(monkeypatch):
    configure_models(monkeypatch)
    info = login().get("/api/llm").json()
    assert info["available"] is True and info["default"] == "yellow-a"
    assert [(m["id"], m["data_class"], m["available"]) for m in info["models"]] == [("yellow-a", "yellow", True), ("red-a", "red", True)]
    assert "yk" not in json.dumps(info) and "rk" not in json.dumps(info)


def test_a_red_model_is_not_offered_without_the_red_key(monkeypatch):
    configure_models(monkeypatch, red_key="")
    c = login()
    info = c.get("/api/llm").json()
    assert {m["id"]: m["available"] for m in info["models"]} == {"yellow-a": True, "red-a": False}
    patch_sources(monkeypatch)
    run = c.post("/api/validations", json={"dataset_version_uuid": DSV}).json()
    r = c.post(f"/api/validations/{run['id']}/llm-review", json={"model": "red-a"})
    assert r.status_code == 422 and "red-data key" in r.json()["detail"]
    assert c.post(f"/api/validations/{run['id']}/llm-review", json={"model": "nope"}).status_code == 422


def test_review_uses_the_chosen_model_and_the_key_of_its_data_class(monkeypatch):
    configure_models(monkeypatch)
    patch_sources(monkeypatch)
    seen = []
    real = llm_review.review

    async def review(text, snap, cmp, bucket, transport=None, model=None):
        return await real(text, snap, cmp, bucket, transport=llm_transport(ANSWER, seen=seen), model=model)

    monkeypatch.setattr(llm_review, "review", review)
    c = login()
    run = c.post("/api/validations", json={"dataset_version_uuid": DSV}).json()
    assert c.post(f"/api/validations/{run['id']}/llm-review", json={"model": "red-a"}).json()["model"] == "red-a"
    for _ in range(100):
        status = c.get(f"/api/validations/{run['id']}/llm-review").json()
        if status["status"] != "running":
            break
        time.sleep(0.05)
    assert status["status"] == "done" and status["model"] == "red-a"
    body, headers = seen
    assert body["model"] == "red-a" and body["max_completion_tokens"] == 9000 and "max_tokens" not in body
    assert headers["authorization"] == "Bearer rk"                      # the red key, not the yellow one
    done = c.get(f"/api/validations/{run['id']}").json()["llm_review"]
    assert done["model"] == "red-a" and done["service"] == "Red A" and done["data_class"] == "red"


def test_logout_clears_the_session_without_a_redirect(monkeypatch):
    monkeypatch.setattr(settings, "DEV_MODE", False)
    r = login().post("/auth/logout")
    assert r.json() == {"ok": True}
    assert "cv_session=" in r.headers["set-cookie"] and "Max-Age=0" in r.headers["set-cookie"]


def test_a_used_up_quota_is_reported_as_such(monkeypatch):
    configure_models(monkeypatch)
    patch_sources(monkeypatch)
    real = llm_review.review

    async def review(text, snap, cmp, bucket, transport=None, model=None):
        return await real(text, snap, cmp, bucket, transport=httpx.MockTransport(lambda req: httpx.Response(429, json={})), model=model)

    monkeypatch.setattr(llm_review, "review", review)
    c = login()
    run = c.post("/api/validations", json={"dataset_version_uuid": DSV}).json()
    c.post(f"/api/validations/{run['id']}/llm-review", json={"model": "yellow-a"})
    for _ in range(100):
        status = c.get(f"/api/validations/{run['id']}/llm-review").json()
        if status["status"] != "running":
            break
        time.sleep(0.05)
    assert status["status"] == "error" and status["error_kind"] == "quota" and status["model"] == "yellow-a"
    assert "Yellow A" in status["error"]


def test_a_submitted_validation_can_be_reopened(monkeypatch):
    patch_sources(monkeypatch)
    c = login()
    run = c.post("/api/validations", json={"dataset_version_uuid": DSV}).json()
    assert c.post(f"/api/validations/{run['id']}/submit").json()["status"] == "submitted"
    assert c.post(f"/api/validations/{run['id']}/reopen").json()["status"] == "draft"


def test_the_fetched_data_descriptor_can_be_downloaded(monkeypatch):
    patch_sources(monkeypatch)
    c = login()
    run = c.post("/api/validations", json={"dataset_version_uuid": DSV}).json()
    r = c.get(f"/api/validations/{run['id']}/descriptor-file")
    if run["descriptor"]:
        assert run["descriptor"]["has_file"] and r.status_code == 200 and r.content
        assert "attachment" in r.headers["content-disposition"]
    else:
        assert r.status_code == 404


def test_the_review_prompt_compares_with_the_kg_and_not_with_the_draft():
    prompt = llm_review.build_prompt("text", {"datasetVersion": {}}, {"findings": [{"status": "only_in_kg"}]}, None)
    assert "<kg_metadata>" in prompt and "<comparison>" not in prompt


def test_the_checklist_has_every_point_of_the_form_and_keeps_old_answers():
    from app.models import new_validation_run, sync_checklist, CheckItem
    run = new_validation_run()
    assert len(run.data_descriptor_checks.items) + len(run.structure_checks.items) == 7
    assert len(run.kge_metadata_checks.dataset_and_version) == 22 and len(run.kge_metadata_checks.subjects) == 9
    assert len(run.kge_metadata_checks.tissue_samples) == 10 and len(run.kge_metadata_checks.project) == 13
    assert len(run.file_repository_checks.items) == 11 and all(i.description for i in run.file_repository_checks.items)
    # a run saved with the old, shorter checklist: answers survive, missing items appear, an answered retired item stays
    old = new_validation_run()
    old.file_repository_checks.items = [CheckItem(label="Naming convention followed", answer="YES", comment="ok"),
                                        CheckItem(label="Licence / Data Descriptor PDF uploaded", answer="NO"),
                                        CheckItem(label="Retired and unanswered")]
    sync_checklist(old)
    labels = [i.label for i in old.file_repository_checks.items]
    assert labels[0] == "Naming convention followed" and old.file_repository_checks.items[0].answer == "YES"
    assert "Service links" in labels and "Licence / Data Descriptor PDF uploaded" in labels and "Retired and unanswered" not in labels


def test_a_validation_can_be_deleted_for_good(monkeypatch):
    patch_sources(monkeypatch)
    c = login()
    run = c.post("/api/validations", json={"dataset_version_uuid": DSV}).json()
    assert c.delete(f"/api/validations/{run['id']}").json() == {"ok": True}
    assert c.get(f"/api/validations/{run['id']}").status_code == 404
    assert run["id"] not in [r["id"] for r in c.get("/api/validations").json()]
    assert c.delete(f"/api/validations/{run['id']}").status_code == 404
