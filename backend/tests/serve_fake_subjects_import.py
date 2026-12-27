import os, sys
os.environ["FRONTEND_DIST_DIR"] = ""+os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))+"/frontend/dist"
os.environ["DEV_MODE"] = "true"; os.environ["DATA_DIR"] = "/tmp/cv-e2e"
sys.path.insert(0, ""+os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))+"/backend")
from tests import test_subjects_import as t
from app.config import settings
from app.routes import subjects_import_routes as routes
settings.LLM_BASE_URL = "https://llm.example/v1"; settings.LLM_API_KEY = "k"; settings.LLM_MODEL = "m"
kg = t.FakeKG(); routes.KG_TRANSPORT = kg.transport(); routes.LLM_TRANSPORT = t.fake_model(no_age_category_for="sub-012")
import app.main as m, uvicorn
from starlette.routing import Route
from starlette.responses import JSONResponse
async def dump(request):
    return JSONResponse({"subjects": sorted(v["https://openminds.om-i.org/props/lookupLabel"] for v in kg.db.values() if v["@type"][0].endswith("/Subject")), "groups": sorted(v["https://openminds.om-i.org/props/lookupLabel"] for v in kg.db.values() if v["@type"][0].endswith("/SubjectGroup")), "linked": sum(1 for v in kg.db.values() if "https://openminds.om-i.org/props/isPartOf" in v), "writes": len(kg.writes)})
m.app.router.routes.insert(0, Route("/__kg", dump))
uvicorn.run(m.app, port=8099, log_level="warning")
