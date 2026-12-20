"""ALB health probes use the task IP as Host and arrive without forwarded HTTPS."""

from fastapi import FastAPI

from .main import app as protected_app
from .main import ready

# Expose exactly one dependency check on the private task network.
# All operator and public application routes still enforce host and HTTPS.
app = FastAPI(
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
    lifespan=protected_app.router.lifespan_context,
)
app.add_api_route("/_task/ready", ready, methods=["GET"])
app.mount("/", protected_app)
