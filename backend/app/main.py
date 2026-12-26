import logging
import os
from fastapi import FastAPI
from starlette.exceptions import HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from .config import settings
from . import auth
from .routes import validation, export_routes, subjects_import_routes

# The validator's own messages (what is fetched from the KG, the Collab drive, the bucket and why it failed) go to the
# log of the pod; LOG_LEVEL=DEBUG adds every request that worked.
logging.basicConfig(level=logging.WARNING, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logging.getLogger("curation_validator").setLevel(os.getenv("LOG_LEVEL", "INFO").upper())

app = FastAPI(title="EBRAINS Curation Validator")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.FRONTEND_ORIGIN],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(validation.router)
app.include_router(validation.info_router)
app.include_router(export_routes.router)
app.include_router(subjects_import_routes.router)


@app.get("/health")
async def health():
    return {"status": "ok"}


class SPAStaticFiles(StaticFiles):
    """The built React app. A page address such as /validations/<id> belongs to the React router, not to a file: when
    the browser asks for it directly (a reload, a pasted link) the app's index.html is served so the router can show
    the page. Unknown /api and /auth addresses stay 404 so that a wrong API call is not mistaken for a page."""

    async def get_response(self, path, scope):
        try:
            response = await super().get_response(path, scope)
        except HTTPException as exc:
            if exc.status_code != 404:
                raise
            response = None
        if response is not None and response.status_code != 404:
            return response
        if path.split("/", 1)[0] in ("api", "auth") or "." in path.rsplit("/", 1)[-1]:
            raise HTTPException(status_code=404)      # a missing API route or file (a .js, .png ...), not a page
        return await super().get_response("index.html", scope)


# In production the container serves the built React app directly (same
# single-container pattern as updated-metadata-wizard), mounted last so it
# never shadows the /api or /auth routes above.
_STATIC_DIR = os.getenv("FRONTEND_DIST_DIR", "/usr/src/app/frontend_dist")
if os.path.isdir(_STATIC_DIR):
    app.mount("/", SPAStaticFiles(directory=_STATIC_DIR, html=True), name="frontend")
