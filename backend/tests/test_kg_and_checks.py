import pytest
import asyncio

from app import checks, kg_client
from app.models import new_validation_run
from tests.fakes import DSV, kg_transport


def snapshot():
    return asyncio.run(kg_client.pull_dataset_version_bundle(DSV, "tok", transport=kg_transport()))


def test_snapshot_reads_real_property_names_and_resolves_references():
    s = snapshot()
    dsv = s["datasetVersion"]
    assert dsv["fullName"] == "Whole brain imaging v1"
    assert dsv["license"] == ["Creative Commons Attribution 4.0"]
    assert dsv["technique"] == ["positron emission tomography"]
    assert dsv["digitalIdentifier"] == "https://doi.org/10.25493/AAAA-BBB"
    assert s["dataset"]["fullName"] == "Whole brain imaging"          # found through the neighbours of the version
    assert [p["name"] for p in s["people"] if p["role"] == "author"] == ["Ada Lovelace", "Alan Turing"]
    assert next(p for p in s["people"] if p["name"] == "Ada Lovelace")["orcid"] == "https://orcid.org/0000-0002-1825-0097"
    assert {"custodian": "Ada Lovelace"}.items() <= {p["role"]: p["name"] for p in s["people"]}.items()


def test_snapshot_embeds_states_and_keeps_all_specimens():
    s = snapshot()
    assert [x["internalIdentifier"] for x in s["subjects"]] == ["sub-01", "sub-02"]
    first = s["subjects"][0]
    assert first["states"][0]["age"]["value"] == 12 and first["states"][0]["ageCategory"] == ["adult"]
    assert first["species"] == ["Mus musculus"] and first["types"] == ["Subject"]
    assert s["tissueSamples"][0]["states"][0]["descendedFrom"]            # linked to the subject state


def test_checks_suggest_from_the_snapshot_and_name_what_is_missing():
    run = new_validation_run(DSV)
    run.kg_snapshot = snapshot()
    checks.apply_source_checks(run)
    by = {i.label: i for i in run.kge_metadata_checks.dataset_and_version}
    assert by["Full name"].auto_result == "YES" and "Whole brain imaging v1" in by["Full name"].auto_note
    assert by["Licence"].auto_result == "YES"
    assert by["Behavioral protocol"].auto_result == "NA"                  # empty, may not apply
    subj = {i.label: i for i in run.kge_metadata_checks.subjects}
    assert subj["Internal identifier"].auto_result == "YES"
    assert subj["Age"].auto_result == "NO" and "sub-02" in subj["Age"].auto_note   # sub-02 has no age
    assert subj["Sex"].auto_result == "NO" and "FDG-PET_sub-02" in subj["Sex"].auto_note
    tissue = {i.label: i for i in run.kge_metadata_checks.tissue_samples}
    assert tissue["Descended from"].auto_result == "YES"
    assert tissue["Origin"].auto_result == "NO"


def test_identical_value_on_dataset_and_version_is_flagged():
    dsv = {"fullName": "Same", "description": "d", "custodian": ["A"]}
    res = checks.ds_dsv_results(dsv, {"fullName": "Same", "description": "other", "custodian": ["B"]})
    assert res["Full name"][0] == "NO" and "inheritance" in res["Full name"][1]
    assert res["Description"][0] == "YES"


def test_a_failed_kg_request_is_logged_with_the_answer_of_the_kg(caplog):
    import asyncio, logging
    import httpx
    from app import kg_client

    def handler(request):
        return httpx.Response(403, json={"message": "no read access to this space"})

    caplog.set_level(logging.INFO, logger="curation_validator")
    with pytest.raises(kg_client.KGError) as err:
        asyncio.run(kg_client.pull_dataset_version_bundle("ea63e8b5-5339-4f6d-8fa4-6b06393f8d01", "secret-token",
                                                          transport=httpx.MockTransport(handler)))
    assert err.value.status == 403
    text = caplog.text
    assert "403" in text and "no read access" in text and "ea63e8b5-5339-4f6d-8fa4-6b06393f8d01" in text
    assert "secret-token" not in text


def test_a_dataset_version_in_the_dataset_space_is_read_in_progress_through_its_references():
    import asyncio
    import httpx
    from app import kg_client
    P, T, I = kg_client.PROPS, kg_client.TYPES, kg_client.KG_PREFIX
    coll_id, smp_id = "33333333-3333-3333-3333-333333333333", "44444444-4444-4444-4444-444444444444"
    dsv_id, sub_id, st_id = "ea63e8b5-5339-4f6d-8fa4-6b06393f8d01", "11111111-1111-1111-1111-111111111111", "22222222-2222-2222-2222-222222222222"
    inst = {
        dsv_id: {"@id": I + dsv_id, "@type": [T + "DatasetVersion"], P + "fullName": "D", P + "studiedSpecimen": [{"@id": I + sub_id}]},
        sub_id: {"@id": I + sub_id, "@type": [T + "Subject"], P + "internalIdentifier": "S1", P + "studiedState": [{"@id": I + st_id}]},
        st_id: {"@id": I + st_id, "@type": [T + "SubjectState"], P + "lookupLabel": "S1 state"},
    }
    inst[dsv_id][P + "studiedSpecimen"].append({"@id": I + coll_id})
    inst[coll_id] = {"@id": I + coll_id, "@type": [T + "TissueSampleCollection"], P + "lookupLabel": "C1"}
    inst[smp_id] = {"@id": I + smp_id, "@type": [T + "TissueSample"], P + "internalIdentifier": "T1", P + "isPartOf": {"@id": I + coll_id}}

    def handler(request):
        path, q = request.url.path, dict(request.url.params)
        if path.endswith("/neighbors"):
            if coll_id in path:   # the sample points to its collection
                return httpx.Response(200, json={"data": {"inbound": [{"id": I + smp_id, "types": [T + "TissueSample"]}]}})
            return httpx.Response(200, json={"data": {"inbound": []}})
        if path.rsplit("/", 1)[-1] in inst:
            assert q.get("stage") == "IN_PROGRESS"   # always the in-progress stage, wherever the instance lives
            return httpx.Response(200, json={"data": inst[path.rsplit("/", 1)[-1]]})
        return httpx.Response(200, json={"data": []})   # the collab space is empty

    snap = asyncio.run(kg_client.pull_dataset_version_bundle(dsv_id, "t", transport=httpx.MockTransport(handler)))
    assert snap["datasetVersion"]["fullName"] == "D"
    assert [s["internalIdentifier"] for s in snap["subjects"]] == ["S1"]
    assert len(snap["subjects"][0]["states"]) == 1
    assert "references" in snap["space"]
    assert [s["internalIdentifier"] for s in snap["tissueSamples"]] == ["T1"]   # a member found through the neighbours of its collection


def test_the_pull_tells_the_curator_what_is_missing():
    # the same fake KG as above: no collab space, one unreadable reference, a collection without members
    import asyncio
    import httpx
    from app import kg_client
    P, T, I = kg_client.PROPS, kg_client.TYPES, kg_client.KG_PREFIX
    dsv_id, coll_id, gone = "ea63e8b5-5339-4f6d-8fa4-6b06393f8d01", "33333333-3333-3333-3333-333333333333", "99999999-9999-9999-9999-999999999999"
    inst = {dsv_id: {"@id": I + dsv_id, "@type": [T + "DatasetVersion"], P + "fullName": "D", P + "studiedSpecimen": [{"@id": I + coll_id}, {"@id": I + gone}]},
            coll_id: {"@id": I + coll_id, "@type": [T + "TissueSampleCollection"], P + "lookupLabel": "C1"}}

    def handler(request):
        last = request.url.path.rsplit("/", 1)[-1]
        if request.url.path.endswith("/neighbors"):
            return httpx.Response(200, json={"data": {"inbound": []}})
        if last in inst:
            return httpx.Response(200, json={"data": inst[last]})
        return httpx.Response(404, json={}) if last == gone else httpx.Response(200, json={"data": []})

    snap = asyncio.run(kg_client.pull_dataset_version_bundle(dsv_id, "t", transport=httpx.MockTransport(handler)))
    text = " ".join(snap["notes"])
    assert "collab space of this dataset is empty" in text and gone in text and "No subjects or tissue samples" in text
