from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.main import SPAStaticFiles


def make(tmp_path):
    (tmp_path / "assets").mkdir()
    (tmp_path / "index.html").write_text("<html>app</html>")
    (tmp_path / "assets" / "app.js").write_text("console.log(1)")
    app = FastAPI()
    app.mount("/", SPAStaticFiles(directory=str(tmp_path), html=True), name="frontend")
    return TestClient(app)


def test_page_addresses_serve_the_app_so_a_reload_works(tmp_path):
    c = make(tmp_path)
    assert c.get("/").text == "<html>app</html>"
    r = c.get("/validations/ae8ceedf-c270-4c8a-a1cb-3f7e94cd3064")
    assert r.status_code == 200 and r.text == "<html>app</html>"
    assert c.get("/assets/app.js").text == "console.log(1)"


def test_missing_files_and_api_addresses_stay_404(tmp_path):
    c = make(tmp_path)
    assert c.get("/assets/missing.js").status_code == 404
    assert c.get("/api/nothing").status_code == 404
    assert c.get("/auth/nothing").status_code == 404
