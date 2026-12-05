from __future__ import annotations

import fcntl
import hashlib
import ipaddress
import re
import secrets
import shutil
import time
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .config import Settings
from .backend import BackendError
from .backend_service import BackendService
from .context import ContextError, snapshot, validate_directory
from .coding import CodingConfig, CodingExecute, CodingPrepare, CodingService
from .coding_runner import CodingError
from .devices import (
    DEVICE_COOKIE, DEVICE_SECONDS, DeviceClaim, DeviceError, DeviceInput,
    DeviceRevoke, DeviceService, PairingCreate,
)
from .device_execution import DeviceExecutionService, ExecutionGrantCreate, ExecutionGrantRevoke
from .engine import Engine
from .execution_contracts import ExecutionContractError, MODE_QUESTIONS, MODE_QUESTION_DISPATCH, resolve_execution
from .bounded_workers import (
    WorkerDispatchConfig, WorkerDispatchError, WorkerDispatchExecute,
    WorkerDispatchPrepare, WorkerDispatchService,
)
from .worker_questions import (
    AnswerPrepare, AnswerPreview, QuestionConfig, QuestionDismiss, QuestionExecute,
    QuestionPrepare, WorkerQuestionError, WorkerQuestionService,
)
from .question_dispatch import QuestionDispatchConfig, QuestionDispatchPrepare, QuestionDispatchError
from .harness import LocalSuperagentHarness
from .model_test_service import ModelTestService
from .provider import ProviderRouter, key_available
from .project_references import (
    MAX_PROJECT_PAGE, ProjectReferenceError, parse_project_references, read_project_references,
)
from .project_resources import (
    ProjectResourceError, parse_project_detail, parse_project_query,
    read_project_detail, read_project_query,
)
from .recovery import MODEL_FIELDS
from .recovery_diagnostics import DiagnosticError, read_diagnostic
from .task_work_summary import TaskWorkSummaryService, WorkSummaryError
from .schemas import (
    ArtifactDecision, BackendCheck, BackendCreate, DefaultModel, Login, ModelCreate, ModelTest, ProjectCreate,
    RecoveryIntentCreate, RecoveryIntentExecute, Resume, RunCreate, RunRetry, TaskCreate,
    SavedViewCreate, SavedViewDelete, SavedViewUpdate,
)
from .saved_views import SavedViewError
from .run_query import RunQueryError, parse_run_query, read_run_page
from .task_board import EMPTY_PAGES, TaskBoardError, parse_task_board, read_task_board
from .task_detail import TaskDetailError, parse_task_detail, read_task_detail
from .task_plans import PlanCreate, PlanDefinition, TaskPlanError, TaskPlanService
from .task_acceptance import (
    AcceptancePreview, AcceptanceWrite, TaskAcceptanceError, TaskAcceptanceService,
    parse_parameters as acceptance_parameters,
)
from .task_plan_revisions import PlanRevisionCreate, PlanRevisionPreview, TaskPlanRevisionService
from .plan_suggestions import (
    PlanSuggestionConfig, PlanSuggestionError, PlanSuggestionExecute,
    PlanSuggestionPrepare, PlanSuggestionService,
)
from .pi_tool_runs import (
    PiToolConfig, PiToolExecute, PiToolPrepare, PiToolRunError, PiToolRunService, step_available,
)
from .task_query import EMPTY_QUERY, MAX_PAGE, TaskQueryError, parse_task_query, read_task_page
from .task_turns import (
    TaskTurnCreate, TaskTurnError, TaskTurnExecute, TaskTurnPrepare, TaskTurnPreview, TaskTurnService, TurnInput,
)
from .workspace_reads import (
    WorkspaceReadError, parse_workspace_counts, parse_workspace_search,
    read_workspace_counts, read_workspace_search,
)
from .workflows import MAX_INTEGER, WorkflowError, WorkflowPublish, WorkflowSave, WorkflowService
from .store import Store


def create_app(settings=None, provider=None, backend_adapter=None) -> FastAPI:
    settings = settings or Settings.from_env()
    store = Store(settings.data_dir)
    engine = Engine(store, provider or ProviderRouter(), settings.poll_interval, settings.workspace)
    model_tests = ModelTestService(store, engine.provider, settings.workspace)
    backends = BackendService(store, backend_adapter)
    task_turns = TaskTurnService(store, settings.workspace)
    workflows = WorkflowService(store)
    devices = DeviceService(store, task_turns)
    device_execution = DeviceExecutionService(devices)
    coding = CodingService(store, settings.workspace)
    task_plans = TaskPlanService(store)
    task_plan_revisions = TaskPlanRevisionService(store)
    plan_suggestions = PlanSuggestionService(store, settings.workspace)
    pi_tools = PiToolRunService(store, settings.workspace)
    worker_dispatch = WorkerDispatchService(store, settings.workspace)
    worker_questions = engine.worker_questions
    question_dispatch = engine.question_dispatch
    task_acceptance = TaskAcceptanceService(store)
    task_work_summary = TaskWorkSummaryService(store, task_acceptance, task_plans)
    sessions = {}
    login_attempts = {}
    claim_attempts = {}
    root = Path(__file__).resolve().parents[1]

    @asynccontextmanager
    async def lifespan(app):
        lock_file = open(settings.data_dir / "worker.lock", "a")
        try:
            fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            lock_file.close()
            raise RuntimeError("Another workbench process owns this data directory") from None
        try:
            engine.start()
            yield
        finally:
            await engine.stop()
            lock_file.close()

    app = FastAPI(title="AI Workbench", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.state.store, app.state.engine = store, engine
    app.state.backends = backends
    app.state.model_tests = model_tests
    app.state.task_turns = task_turns
    app.state.workflows = workflows
    app.state.devices = devices
    app.state.device_execution = device_execution
    app.state.coding = coding
    app.state.task_plans = task_plans
    app.state.task_plan_revisions = task_plan_revisions
    app.state.plan_suggestions = plan_suggestions
    app.state.pi_tools = pi_tools
    app.state.worker_dispatch = worker_dispatch
    app.state.worker_questions = worker_questions
    app.state.question_dispatch = question_dispatch
    app.state.task_acceptance = task_acceptance
    app.state.task_work_summary = task_work_summary
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=list(settings.allowed_hosts))

    def loopback(request):
        try:
            return ipaddress.ip_address(request.client.host).is_loopback
        except ValueError:
            return request.client.host == "testclient"

    def authorized(request):
        if DEVICE_COOKIE in request.cookies:
            return False
        if not settings.access_token:
            return loopback(request)
        session = request.cookies.get("workbench_session", "")
        return sessions.get(hashlib.sha256(session.encode()).hexdigest(), 0) > time.time()

    @app.middleware("http")
    async def boundary(request: Request, call_next):
        if not settings.access_token and not loopback(request):
            return JSONResponse({"detail": "Remote access requires WORKBENCH_ACCESS_TOKEN"}, status_code=403)
        if request.url.path.startswith("/api/"):
            if request.headers.get("sec-fetch-site") == "cross-site":
                return JSONResponse({"detail": "Cross-site access denied"}, status_code=403)
            public_paths = {"/api/auth", "/api/auth/state", "/api/device/claim",
                            "/api/device/session", "/api/device/logout"}
            device_paths = {"/api/device/task", "/api/device/events", "/api/device/messages",
                            "/api/device/runs", "/api/device/execution-grants"}
            is_device_path = (
                request.url.path in device_paths
                or re.fullmatch(r"/api/device/messages/requests/[^/]+", request.url.path) is not None
                or re.fullmatch(r"/api/device/runs/[^/]+", request.url.path) is not None
                or re.fullmatch(r"/api/device/execution-grants/[^/]+(?:/execute)?", request.url.path) is not None
            )
            if DEVICE_COOKIE in request.cookies and not (
                request.url.path in public_paths | {"/api/logout"} or is_device_path
            ):
                return JSONResponse({"detail": {"code": "device_scope_forbidden"}}, status_code=403)
            if request.url.path not in public_paths and not is_device_path and not (
                DEVICE_COOKIE in request.cookies and request.url.path == "/api/logout"
            ) and not authorized(request):
                return JSONResponse({"detail": "Authentication required"}, status_code=401)
            if request.method not in {"GET", "HEAD", "OPTIONS"}:
                origin = request.headers.get("origin")
                expected = f"{request.url.scheme}://{request.url.netloc}"
                if origin and origin.rstrip("/") != expected:
                    return JSONResponse({"detail": "Origin not allowed"}, status_code=403)
                if request.headers.get("x-workbench-request") != "1":
                    return JSONResponse({"detail": "Missing request boundary"}, status_code=403)
                try:
                    length = int(request.headers.get("content-length", "0") or "0")
                except ValueError:
                    return JSONResponse({"detail": "Invalid content length"}, status_code=400)
                if length > 131072:
                    return JSONResponse({"detail": "Request too large"}, status_code=413)
                size = 0
                chunks = []
                async for chunk in request.stream():
                    size += len(chunk)
                    if size > 131072:
                        return JSONResponse({"detail": "Request too large"}, status_code=413)
                    chunks.append(chunk)
                # Starlette reuses cached request bytes for downstream schema parsing.
                request._body = b"".join(chunks)
                if re.fullmatch(r"/api/tasks/[^/]+/acceptance/(preview|decisions)", request.url.path):
                    from .task_acceptance import _load
                    try:
                        _load(request._body.decode("utf-8", "strict"))
                    except (ValueError, UnicodeError, TypeError):
                        return JSONResponse({"detail": {"code": "task_acceptance_input_invalid"}}, status_code=422)
                if request.url.path == "/api/device/claim":
                    address = request.client.host
                    clock = time.monotonic()
                    attempts = [stamp for stamp in claim_attempts.get(address, []) if clock - stamp < 60]
                    if len(attempts) >= 8:
                        return JSONResponse({"detail": {"code": "device_claim_rate_limited"}}, status_code=429)
                    # Bound memory for addresses with no recent activity.
                    if len(claim_attempts) > 2048:
                        for key in list(claim_attempts):
                            if not claim_attempts[key] or clock - claim_attempts[key][-1] >= 60:
                                claim_attempts.pop(key, None)
                    claim_attempts[address] = attempts + [clock]
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
            "img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; "
            "base-uri 'self'; form-action 'self'"
        )
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        return response

    @app.exception_handler(KeyError)
    async def not_found(request, exc):
        return JSONResponse({"detail": "Object not found"}, status_code=404)

    @app.exception_handler(ContextError)
    async def context_error(request, exc):
        return JSONResponse({"detail": str(exc)}, status_code=422)

    @app.exception_handler(CodingError)
    async def coding_error(request, exc):
        return JSONResponse({"detail": {"code": exc.code}}, status_code=exc.status)

    @app.exception_handler(BackendError)
    async def backend_error(request, exc):
        status = 422 if exc.code in {"backend_check_confirmation_required", "backend_read_confirmation_required"} else 409
        return JSONResponse({"detail": exc.code}, status_code=status)

    @app.exception_handler(SavedViewError)
    async def saved_view_error(request, exc):
        return JSONResponse({"detail": exc.detail()}, status_code=exc.status)

    @app.exception_handler(TaskQueryError)
    async def task_query_error(request, exc):
        return JSONResponse({"detail": {"code": exc.code}}, status_code=exc.status)

    @app.exception_handler(RunQueryError)
    async def run_query_error(request, exc):
        return JSONResponse({"detail": {"code": exc.code}}, status_code=exc.status)

    @app.exception_handler(TaskBoardError)
    async def task_board_error(request, exc):
        return JSONResponse({"detail": {"code": exc.code}}, status_code=exc.status)

    @app.exception_handler(TaskDetailError)
    async def task_detail_error(request, exc):
        return JSONResponse({"detail": {"code": exc.code}}, status_code=exc.status)

    @app.exception_handler(TaskPlanError)
    async def task_plan_error(request, exc):
        return JSONResponse({"detail": {"code": exc.code}}, status_code=exc.status)

    @app.exception_handler(TaskAcceptanceError)
    async def task_acceptance_error(request, exc):
        return JSONResponse({"detail": {"code": exc.code}}, status_code=exc.status)

    @app.exception_handler(PlanSuggestionError)
    async def plan_suggestion_error(request, exc):
        return JSONResponse({"detail": {"code": exc.code}}, status_code=exc.status)

    @app.exception_handler(PiToolRunError)
    async def pi_tools_error(request, exc):
        return JSONResponse({"detail": {"code": exc.code}}, status_code=exc.status)

    @app.exception_handler(WorkerDispatchError)
    async def worker_dispatch_error(request, exc):
        return JSONResponse({"detail": {"code": exc.code}}, status_code=exc.status)

    @app.exception_handler(WorkerQuestionError)
    async def worker_question_error(request, exc):
        return JSONResponse({"detail": {"code": exc.code}}, status_code=exc.status)

    @app.exception_handler(QuestionDispatchError)
    async def question_dispatch_error(request, exc):
        return JSONResponse({"detail": {"code": exc.code}}, status_code=exc.status)

    @app.exception_handler(ExecutionContractError)
    async def execution_contract_error(request, exc):
        return JSONResponse({"detail": {"code": exc.code}}, status_code=409)

    @app.exception_handler(DiagnosticError)
    async def recovery_diagnostic_error(request, exc):
        return JSONResponse({"detail": {"code": exc.code}}, status_code=exc.status)

    @app.exception_handler(WorkSummaryError)
    async def task_work_summary_error(request, exc):
        return JSONResponse({"detail": {"code": exc.code}}, status_code=exc.status)

    @app.exception_handler(TaskTurnError)
    async def task_turn_error(request, exc):
        return JSONResponse({"detail": {"code": exc.code}}, status_code=exc.status)

    @app.exception_handler(WorkflowError)
    async def workflow_error(request, exc):
        return JSONResponse({"detail": {"code": exc.code}}, status_code=exc.status)

    @app.exception_handler(DeviceError)
    async def device_error(request, exc):
        return JSONResponse({"detail": {"code": exc.code}}, status_code=exc.status)

    @app.exception_handler(RequestValidationError)
    async def validation_error(request, exc):
        if "/acceptance" in request.url.path or request.url.path == "/api/task-acceptances":
            return JSONResponse({"detail": {"code": "task_acceptance_input_invalid"}}, status_code=422)
        if request.url.path.startswith(("/api/device/", "/api/devices")):
            # Pairing/session secrets must not be echoed by Pydantic's input field.
            return JSONResponse({"detail": {"code": "device_input_invalid"}}, status_code=422)
        from fastapi.exception_handlers import request_validation_exception_handler
        return await request_validation_exception_handler(request, exc)

    @app.exception_handler(WorkspaceReadError)
    async def workspace_read_error(request, exc):
        return JSONResponse({"detail": {"code": exc.code}}, status_code=exc.status)

    @app.exception_handler(ProjectReferenceError)
    async def project_reference_error(request, exc):
        return JSONResponse({"detail": {"code": exc.code}}, status_code=exc.status)

    @app.exception_handler(ProjectResourceError)
    async def project_resource_error(request, exc):
        return JSONResponse({"detail": {"code": exc.code}}, status_code=exc.status)

    @app.get("/api/auth/state")
    async def auth_state(request: Request):
        return {"authenticated": authorized(request), "required": bool(settings.access_token),
                "mode": "device" if DEVICE_COOKIE in request.cookies else (
                    "token" if settings.access_token else "local")}

    @app.post("/api/auth")
    async def login(body: Login, request: Request, response: Response):
        address = request.client.host
        attempts = [v for v in login_attempts.get(address, []) if time.monotonic() - v < 60]
        if len(attempts) >= 8:
            raise HTTPException(429, "Too many attempts; wait a minute")
        login_attempts[address] = attempts + [time.monotonic()]
        if not settings.access_token or not secrets.compare_digest(body.token, settings.access_token):
            raise HTTPException(401, "Invalid access token")
        session = secrets.token_urlsafe(40)
        sessions[hashlib.sha256(session.encode()).hexdigest()] = time.time() + 43200
        response.set_cookie("workbench_session", session, httponly=True, secure=settings.secure_cookie,
                            samesite="strict", max_age=43200)
        response.delete_cookie(DEVICE_COOKIE)
        return {"authenticated": True}

    @app.post("/api/logout")
    async def logout(request: Request, response: Response):
        session = request.cookies.get("workbench_session", "")
        sessions.pop(hashlib.sha256(session.encode()).hexdigest(), None)
        response.delete_cookie("workbench_session")
        response.delete_cookie(DEVICE_COOKIE)
        return {"ok": True}

    @app.get("/healthz")
    async def health():
        return {"status": "ok"}

    def public_model(model):
        return {**model, "key_available": key_available(model),
                "latest_test": model_tests.latest(model["id"])}

    @app.get("/api/bootstrap")
    async def bootstrap():
        from .pi_provider import pi_sdk_available
        local_harnesses = [
            {"id": name, "label": label, "available": bool(shutil.which(name)), "auth": "unverified"}
            for name, label in (("codex", "Codex CLI"), ("claude", "Claude Code"),
                                ("opencode", "OpenCode"), ("t3", "T3 Code"))
        ]
        connections = store.list("backend_connections")
        cached = {}
        for connection in connections:
            try:
                cached[connection["id"]] = store.cached_conversations(connection["id"])
            except BackendError as exc:
                if exc.code != "backend_revoked":
                    raise
        return {"projects": store.list("projects"), "models": [public_model(m) for m in store.list("models")],
                "tasks": store.list("tasks"),
                "runs": [run for run in store.list("runs")
                         if run.get("run_kind", "execution") == "execution"],
                "backends": connections,
                "backend_conversations": cached,
                "workspace": str(settings.workspace), "access": "read_only",
                "default_model_id": store.get_setting("default_model_id", settings.default_model_id),
                "local_harnesses": local_harnesses,
                "capabilities": {"code_write": False, "shell": False, "deployment": False,
                                 "backend_sync": backends.read_adapter is not None,
                                 "parallel_research": True, "max_parallel": 2,
                                 "agent_work": True,
                                 "task_query": True,
                                 "task_board": True,
                                 "run_query": True,
                                 "task_detail": True,
                                 "task_conversation": True,
                                 "workflow_versions": True,
                                 "device_continuation": True,
                                 "device_run_history": True,
                                 "device_execution_delegation": True,
                                 "isolated_coding": True,
                                 "coding_continuation": True,
                                 "coding_reconciliation": True,
                                 "coding_pytest": True,
                                 "coding_node_test": True,
                                 "coding_new_files": True,
                                 "coding_report_references": True,
                                 "pi_sdk": pi_sdk_available(),
                                 "pi_tools_v1": step_available(),
                                 "task_plans": True,
                                 "task_plan_revisions": True,
                                 "nested_task_plans": True,
                                 "task_plan_suggestions": True,
                                 "task_turn_discard": True,
                                 "task_artifact_references": True,
                                 "execution_contract_v1": True,
                                 "worker_dispatch_v1": True,
                                 "worker_questions_v1": True,
                                 "question_dispatch_v1": True,
                                 "task_acceptance_v1": True,
                                 "task_work_summary_v1": True,
                                 "workspace_counts": True,
                                 "workspace_search": True,
                                 "project_references": True,
                                 "project_detail": True,
                                 "project_query": True,
                                 "harness": LocalSuperagentHarness.capabilities()}}

    def device_parameters(request, allowed=()):
        if any(
            key not in allowed or len(request.query_params.getlist(key)) != 1
            for key in request.query_params
        ):
            raise DeviceError("device_parameters_invalid", 422)

    @app.get("/api/devices")
    def device_list(request: Request, page: int = Query(1, ge=1, le=MAX_PAGE)):
        device_parameters(request, {"page"})
        return devices.list(page)

    @app.post("/api/devices/pairings")
    def device_pair(body: PairingCreate, request: Request):
        device_parameters(request)
        return devices.pair(body)

    @app.get("/api/devices/pairings/{pairing_id}")
    def device_pair_read(pairing_id: str, request: Request):
        device_parameters(request)
        return devices.pairing(pairing_id)

    @app.post("/api/devices/{identifier}/revoke")
    def device_revoke(identifier: str, body: DeviceRevoke, request: Request):
        device_parameters(request)
        return devices.revoke(identifier, body)

    @app.get("/api/devices/operations/{request_id}")
    def device_operation(request_id: str, request: Request):
        device_parameters(request)
        return devices.operation(request_id)

    @app.get("/api/devices/{device_id}/execution")
    def owner_execution(device_id: str, request: Request):
        device_parameters(request)
        return device_execution.owner(device_id)

    @app.post("/api/devices/{device_id}/execution-grants")
    def owner_execution_grant(device_id: str, body: ExecutionGrantCreate, request: Request):
        device_parameters(request)
        return device_execution.create(device_id, body)

    @app.post("/api/devices/{device_id}/execution-grants/{grant_id}/revoke")
    def owner_execution_revoke(device_id: str, grant_id: str, body: ExecutionGrantRevoke, request: Request):
        device_parameters(request)
        return device_execution.revoke(device_id, grant_id, body)

    @app.get("/api/devices/{device_id}/execution-operations/{request_id}")
    def owner_execution_operation(device_id: str, request_id: str, request: Request):
        device_parameters(request)
        return device_execution.operation(device_id, request_id)

    @app.post("/api/device/claim")
    def device_claim(body: DeviceClaim, request: Request, response: Response):
        device_parameters(request)
        device = devices.claim(body)
        response.set_cookie(
            DEVICE_COOKIE, body.device_secret, httponly=True, secure=settings.secure_cookie,
            samesite="strict", max_age=DEVICE_SECONDS,
        )
        return device

    @app.get("/api/device/session")
    def device_session(request: Request):
        device_parameters(request)
        return devices.session(request.cookies.get(DEVICE_COOKIE, ""))

    @app.post("/api/device/logout")
    def device_logout(body: DeviceInput, request: Request, response: Response):
        device_parameters(request)
        response.delete_cookie(DEVICE_COOKIE)
        return {"ok": True}

    @app.get("/api/device/task")
    def device_task(request: Request):
        device_parameters(request)
        return devices.task(request.cookies.get(DEVICE_COOKIE, ""))

    @app.get("/api/device/events")
    def device_events(request: Request, after: int = Query(..., ge=0, le=(1 << 53) - 1)):
        device_parameters(request, {"after"})
        return devices.events(request.cookies.get(DEVICE_COOKIE, ""), after)

    @app.get("/api/device/runs")
    def device_runs(request: Request, page: int = Query(1, ge=1, le=MAX_PAGE)):
        device_parameters(request, {"page"})
        return devices.runs(
            request.cookies.get(DEVICE_COOKIE, ""), page,
            request.headers.get("x-workbench-device-id"),
        )

    @app.get("/api/device/runs/{identifier}")
    def device_run(identifier: str, request: Request):
        device_parameters(request)
        return devices.run(
            request.cookies.get(DEVICE_COOKIE, ""), identifier,
            request.headers.get("x-workbench-device-id"),
        )

    @app.get("/api/device/execution-grants")
    def device_execution_current(request: Request):
        device_parameters(request)
        return device_execution.read(
            request.cookies.get(DEVICE_COOKIE, ""), request.headers.get("x-workbench-device-id"),
        )

    @app.get("/api/device/execution-grants/{grant_id}")
    def device_execution_read(grant_id: str, request: Request):
        device_parameters(request)
        return device_execution.read(
            request.cookies.get(DEVICE_COOKIE, ""), request.headers.get("x-workbench-device-id"), grant_id,
        )

    @app.post("/api/device/execution-grants/{grant_id}/execute")
    def device_execution_execute(grant_id: str, body: TaskTurnExecute, request: Request):
        device_parameters(request)
        return device_execution.execute(
            request.cookies.get(DEVICE_COOKIE, ""), request.headers.get("x-workbench-device-id"), grant_id, body,
        )

    @app.post("/api/device/messages")
    def device_message(body: TaskTurnCreate, request: Request):
        device_parameters(request)
        return devices.save_message(
            request.cookies.get(DEVICE_COOKIE, ""), body,
            request.headers.get("x-workbench-device-id"),
        )

    @app.get("/api/device/messages/requests/{request_id}")
    def device_message_receipt(request_id: str, request: Request):
        device_parameters(request)
        return devices.message_receipt(
            request.cookies.get(DEVICE_COOKIE, ""), request_id,
            request.headers.get("x-workbench-device-id"),
        )

    @app.get("/api/projects/query")
    def project_query(
        request: Request,
        q: str = Query("", max_length=2000),
        page: int = Query(1, ge=1, le=MAX_PROJECT_PAGE),
        page_size: int = Query(20, ge=20, le=100),
    ):
        allowed = {"q", "page", "page_size"}
        if any(
            key not in allowed or len(request.query_params.getlist(key)) != 1
            for key in request.query_params
        ):
            raise ProjectResourceError("project_query_parameters_invalid")
        candidate = parse_project_query(q, page, page_size)
        return read_project_query(store.path, candidate)

    @app.get("/api/projects/{identifier:path}/detail")
    def project_detail(identifier: str, request: Request):
        if request.query_params:
            raise ProjectResourceError("project_detail_parameters_invalid")
        candidate = parse_project_detail(identifier)
        return read_project_detail(store.path, candidate)

    @app.get("/api/project-references")
    def project_references(
        request: Request,
        q: str = Query("", max_length=2000),
        page: int = Query(1, ge=1, le=MAX_PROJECT_PAGE),
        page_size: int = Query(20, ge=20, le=100),
        selected: str = Query("[]", max_length=24000),
    ):
        allowed = {"q", "page", "page_size", "selected"}
        if any(
            key not in allowed or len(request.query_params.getlist(key)) != 1
            for key in request.query_params
        ):
            raise ProjectReferenceError("project_references_parameters_invalid")
        candidate = parse_project_references(q, page, page_size, selected)
        return read_project_references(store.path, candidate)

    @app.get("/api/workspace/counts")
    def workspace_counts(
        request: Request,
        projects: str = Query("[]", max_length=24000),
        scope_project_id: str | None = Query(None, min_length=1, max_length=100),
    ):
        allowed = {"projects", "scope_project_id"}
        if any(
            key not in allowed or len(request.query_params.getlist(key)) != 1
            for key in request.query_params
        ):
            raise WorkspaceReadError("workspace_counts_parameters_invalid")
        candidate = parse_workspace_counts(projects, scope_project_id)
        return read_workspace_counts(store.path, candidate)

    @app.get("/api/workspace/search")
    def workspace_search(
        request: Request,
        q: str = Query("", max_length=2000),
        limit: int = Query(20, ge=20, le=50),
        scope_project_id: str | None = Query(None, min_length=1, max_length=100),
    ):
        allowed = {"q", "limit", "scope_project_id"}
        if any(
            key not in allowed or len(request.query_params.getlist(key)) != 1
            for key in request.query_params
        ):
            raise WorkspaceReadError("workspace_search_parameters_invalid")
        candidate = parse_workspace_search(q, limit, scope_project_id)
        return read_workspace_search(store.path, candidate)

    @app.post("/api/projects", status_code=201)
    async def project_create(body: ProjectCreate):
        validate_directory(settings.workspace, body.directory)
        return store.add("projects", body.model_dump(), "project.created")

    @app.get("/api/tasks/board")
    def task_board(
        request: Request,
        query: str = Query(EMPTY_QUERY, max_length=24000),
        pages: str = Query(EMPTY_PAGES, max_length=1024),
        scope_project_id: str | None = Query(None, min_length=1, max_length=100),
    ):
        allowed = {"query", "pages", "scope_project_id"}
        if any(
            key not in allowed or len(request.query_params.getlist(key)) != 1
            for key in request.query_params
        ):
            raise TaskBoardError("task_board_parameters_invalid")
        candidate = parse_task_board(query, pages, scope_project_id)
        return read_task_board(store.path, candidate)

    @app.get("/api/tasks/query")
    def task_query(
        request: Request,
        query: str = Query(EMPTY_QUERY, max_length=24000),
        sorts: str = Query("[]", max_length=1024),
        scope_project_id: str | None = Query(None, min_length=1, max_length=100),
        page: int = Query(1, ge=1, le=MAX_PAGE),
        page_size: int = Query(20, ge=20, le=100),
    ):
        allowed = {"query", "sorts", "scope_project_id", "page", "page_size"}
        if any(
            key not in allowed or len(request.query_params.getlist(key)) != 1
            for key in request.query_params
        ):
            raise TaskQueryError("task_query_parameters_invalid")
        candidate = parse_task_query(query, sorts, scope_project_id, page, page_size)
        return read_task_page(store.path, candidate)

    @app.get("/api/saved-views")
    async def saved_view_list(
        request: Request, scope_type: str | None = None, project_id: str | None = None,
        offset: int = Query(0, ge=0, le=9007199254740991), limit: int = Query(100, ge=1, le=100),
    ):
        allowed = {"scope_type", "project_id", "offset", "limit"}
        if any(
            key not in allowed or len(request.query_params.getlist(key)) != 1
            for key in request.query_params
        ):
            raise SavedViewError("saved_view_query_invalid", 422)
        return store.list_saved_views(scope_type, project_id, offset, limit)

    @app.get("/api/saved-views/{identifier}")
    async def saved_view_read(identifier: str):
        return store.saved_view(identifier)

    @app.post("/api/saved-views", status_code=201)
    async def saved_view_create(body: SavedViewCreate):
        return store.create_saved_view(body.model_dump())

    @app.put("/api/saved-views/{identifier}")
    async def saved_view_update(identifier: str, body: SavedViewUpdate):
        return store.update_saved_view(identifier, body.model_dump())

    @app.post("/api/saved-views/{identifier}/delete")
    async def saved_view_delete(identifier: str, body: SavedViewDelete):
        return store.delete_saved_view(identifier, body.expected_revision)

    @app.post("/api/models", status_code=201)
    async def model_create(body: ModelCreate):
        return public_model(store.add("models", body.model_dump(), "model.configured"))

    @app.post("/api/models/enable-codex")
    async def enable_codex():
        if not shutil.which("codex"):
            raise HTTPException(422, "Codex CLI was not found on PATH")
        existing = next((model for model in store.list("models") if model.get("kind") == "codex_cli"), None)
        if existing:
            return {"model": public_model(existing), "created": False,
                    "note": "Codex CLI 配置已存在；尚未发起请求"}
        model = store.add("models", {
            "kind": "codex_cli", "name": "Codex CLI", "endpoint": "codex://local",
            "model": "codex-cli", "key_env": "",
        }, "model.codex_enabled")
        return {"model": public_model(model), "created": True,
                "note": "Codex CLI 配置已启用；尚未发起请求"}

    @app.post("/api/models/{identifier}/test")
    async def model_test(identifier: str, body: ModelTest):
        if not body.consent:
            raise HTTPException(422, "model_test_confirmation_required")
        try:
            return await model_tests.start(identifier, body.request_id)
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc

    @app.get("/api/models/{identifier}/tests/{request_id}")
    async def model_test_status(identifier: str, request_id: str):
        try:
            return model_tests.read(identifier, request_id)
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc

    @app.post("/api/settings/default-model")
    async def default_model(body: DefaultModel):
        model = store.get("models", body.model_id)
        store.set_setting("default_model_id", model["id"])
        return {"model_id": model["id"], "name": model["name"], "note": "保存默认模型不发起请求"}

    def workflow_parameters(request, allowed=()):
        if any(
            key not in allowed or len(request.query_params.getlist(key)) != 1
            for key in request.query_params
        ):
            raise WorkflowError("workflow_parameters_invalid", 422)

    @app.get("/api/workflows/local-research")
    def workflow_read(request: Request):
        workflow_parameters(request)
        return workflows.read()

    @app.get("/api/workflows/local-research/versions")
    def workflow_versions(request: Request, page: int = Query(1, ge=1, le=MAX_PAGE)):
        workflow_parameters(request, {"page"})
        return workflows.versions(page)

    @app.get("/api/workflows/local-research/versions/{version}")
    def workflow_version(version: str, request: Request):
        workflow_parameters(request)
        if not re.fullmatch(r"[1-9][0-9]{0,15}", version):
            raise WorkflowError("workflow_version_invalid", 422)
        return workflows.version(int(version))

    @app.post("/api/workflows/local-research/draft")
    def workflow_save(body: WorkflowSave, request: Request):
        workflow_parameters(request)
        return workflows.save(body)

    @app.get("/api/workflows/local-research/impact")
    def workflow_impact(
        request: Request, revision: int = Query(..., ge=1, le=MAX_INTEGER),
        definition_hash: str = Query(..., pattern=r"^[0-9a-f]{64}$"),
    ):
        workflow_parameters(request, {"revision", "definition_hash"})
        return workflows.impact(revision, definition_hash)

    @app.post("/api/workflows/local-research/publish")
    def workflow_publish(body: WorkflowPublish, request: Request):
        workflow_parameters(request)
        return workflows.publish(body)

    @app.get("/api/workflows/local-research/operations/{request_id}")
    def workflow_operation(request_id: str, request: Request):
        workflow_parameters(request)
        return workflows.operation(request_id)

    @app.post("/api/tasks", status_code=201)
    async def task_create(body: TaskCreate):
        project = store.get("projects", body.project_id)
        snapshot(settings.workspace, project, body.files)
        return store.add("tasks", body.model_dump(), "task.created")

    @app.post("/api/tasks/{identifier}/preview")
    async def task_preview(identifier: str):
        task = store.get("tasks", identifier)
        from .question_dispatch import require_no_lock as require_dispatch_no_lock
        with task_plans.reader() as db:
            require_dispatch_no_lock(db, identifier)
        project = store.get("projects", task["project_id"])
        text, evidence = snapshot(settings.workspace, project, task["files"])
        from .task_plan_scope import current_scope
        with task_plans.reader() as db:
            scope = current_scope(db, identifier)
        return {"goal": task["goal"], "acceptance": task["acceptance"], "notes": project["notes"],
                "text": text, "evidence": evidence, "bytes": len(text.encode()),
                "access": "read_only", "tools": [],
                "context_hash": hashlib.sha256(json_bytes(task, project, text, scope)).hexdigest(),
                **({"task_plan_scope": scope} if scope is not None else {})}

    @app.get("/api/tasks/{identifier}/plan")
    def task_plan_read(identifier: str, request: Request):
        if request.query_params:
            raise TaskPlanError("task_plan_parameters_invalid", 422)
        return task_plans.read(identifier)

    @app.post("/api/tasks/{identifier}/plan/preview")
    def task_plan_preview(identifier: str, body: PlanDefinition, request: Request):
        if request.query_params:
            raise TaskPlanError("task_plan_parameters_invalid", 422)
        return task_plans.preview(identifier, body)

    @app.post("/api/tasks/{identifier}/plan")
    def task_plan_create(identifier: str, body: PlanCreate, request: Request):
        if request.query_params:
            raise TaskPlanError("task_plan_parameters_invalid", 422)
        return task_plans.create(identifier, body)

    @app.get("/api/tasks/{identifier}/plan/operations/{request_id}")
    def task_plan_operation(identifier: str, request_id: str, request: Request):
        if request.query_params:
            raise TaskPlanError("task_plan_parameters_invalid", 422)
        return task_plans.operation(identifier, request_id)

    @app.post("/api/tasks/{identifier}/plan/revisions/preview")
    def task_plan_revision_preview(identifier: str, body: PlanRevisionPreview, request: Request):
        if request.query_params:
            raise TaskPlanError("task_plan_parameters_invalid", 422)
        return task_plan_revisions.preview(identifier, body)

    @app.post("/api/tasks/{identifier}/plan/revisions")
    def task_plan_revise(identifier: str, body: PlanRevisionCreate, request: Request):
        if request.query_params:
            raise TaskPlanError("task_plan_parameters_invalid", 422)
        return task_plan_revisions.revise(identifier, body)

    @app.get("/api/tasks/{identifier}/plan/versions")
    def task_plan_versions(identifier: str, request: Request, page: int = Query(1, ge=1, le=MAX_PAGE)):
        if any(
            key != "page" or len(request.query_params.getlist(key)) != 1
            for key in request.query_params
        ):
            raise TaskPlanError("task_plan_parameters_invalid", 422)
        return task_plan_revisions.versions(identifier, page)

    @app.get("/api/tasks/{identifier}/plan/versions/{version}")
    def task_plan_version(identifier: str, version: str, request: Request):
        if request.query_params:
            raise TaskPlanError("task_plan_parameters_invalid", 422)
        if not re.fullmatch(r"[1-9][0-9]{0,2}", version):
            raise TaskPlanError("task_plan_version_invalid", 422)
        return task_plan_revisions.version(identifier, int(version))

    def plan_suggestion_parameters(request):
        if request.query_params:
            raise PlanSuggestionError("plan_suggestion_parameters_invalid", 422)

    @app.post("/api/tasks/{identifier}/plan-suggestions/preview")
    def plan_suggestion_preview(identifier: str, body: PlanSuggestionConfig, request: Request):
        plan_suggestion_parameters(request)
        return plan_suggestions.preview(identifier, body)

    @app.post("/api/tasks/{identifier}/plan-suggestions/prepare")
    def plan_suggestion_prepare(identifier: str, body: PlanSuggestionPrepare, request: Request):
        plan_suggestion_parameters(request)
        return plan_suggestions.prepare(identifier, body)

    @app.get("/api/tasks/{identifier}/plan-suggestions")
    def plan_suggestion_prepared(identifier: str, request: Request):
        plan_suggestion_parameters(request)
        return plan_suggestions.read(identifier)

    @app.get("/api/tasks/{identifier}/plan-suggestions/{request_id}")
    def plan_suggestion_read(identifier: str, request_id: str, request: Request):
        plan_suggestion_parameters(request)
        return plan_suggestions.read(identifier, request_id)

    @app.post("/api/tasks/{identifier}/plan-suggestions/{request_id}/execute")
    async def plan_suggestion_execute(
        identifier: str, request_id: str, body: PlanSuggestionExecute, request: Request,
    ):
        plan_suggestion_parameters(request)
        if request_id != body.request_id:
            raise PlanSuggestionError("plan_suggestion_request_conflict")
        result = plan_suggestions.execute(identifier, body)
        return result

    @app.post("/api/tasks/{identifier}/plan-suggestions/{request_id}/discard")
    def plan_suggestion_discard(
        identifier: str, request_id: str, body: PlanSuggestionExecute, request: Request,
    ):
        plan_suggestion_parameters(request)
        if request_id != body.request_id:
            raise PlanSuggestionError("plan_suggestion_request_conflict")
        return plan_suggestions.discard(identifier, body)

    def pi_tools_parameters(request):
        if request.query_params:
            raise PiToolRunError("pi_tools_parameters_invalid", 422)

    @app.post("/api/tasks/{identifier}/pi-tools/preview")
    def pi_tools_preview(identifier: str, body: PiToolConfig, request: Request):
        pi_tools_parameters(request)
        return pi_tools.preview(identifier, body)

    @app.post("/api/tasks/{identifier}/pi-tools/prepare")
    def pi_tools_prepare(identifier: str, body: PiToolPrepare, request: Request):
        pi_tools_parameters(request)
        return pi_tools.prepare(identifier, body)

    @app.get("/api/tasks/{identifier}/pi-tools")
    def pi_tools_prepared(identifier: str, request: Request):
        pi_tools_parameters(request)
        return pi_tools.read(identifier)

    @app.get("/api/tasks/{identifier}/pi-tools/{request_id}")
    def pi_tools_read(identifier: str, request_id: str, request: Request):
        pi_tools_parameters(request)
        return pi_tools.read(identifier, request_id)

    def worker_dispatch_parameters(request):
        if request.query_params:
            raise WorkerDispatchError("worker_dispatch_parameters_invalid", 422)

    @app.post("/api/tasks/{identifier}/worker-dispatches/preview")
    def worker_dispatch_preview(identifier: str, body: WorkerDispatchConfig, request: Request):
        worker_dispatch_parameters(request)
        return worker_dispatch.preview(identifier, body)

    @app.post("/api/tasks/{identifier}/worker-dispatches/prepare")
    def worker_dispatch_prepare(identifier: str, body: WorkerDispatchPrepare, request: Request):
        worker_dispatch_parameters(request)
        return worker_dispatch.prepare(identifier, body)

    @app.get("/api/tasks/{identifier}/worker-dispatches")
    def worker_dispatch_list(identifier: str, request: Request):
        worker_dispatch_parameters(request)
        return worker_dispatch.read(identifier)

    @app.get("/api/tasks/{identifier}/worker-dispatches/{request_id}")
    def worker_dispatch_read(identifier: str, request_id: str, request: Request):
        worker_dispatch_parameters(request)
        return worker_dispatch.read(identifier, request_id)

    @app.post("/api/tasks/{identifier}/worker-dispatches/{request_id}/execute")
    def worker_dispatch_execute(
        identifier: str, request_id: str, body: WorkerDispatchExecute, request: Request,
    ):
        worker_dispatch_parameters(request)
        return worker_dispatch.execute(identifier, request_id, body)

    @app.post("/api/tasks/{identifier}/worker-dispatches/{request_id}/discard")
    def worker_dispatch_discard(
        identifier: str, request_id: str, body: WorkerDispatchExecute, request: Request,
    ):
        worker_dispatch_parameters(request)
        return worker_dispatch.discard(identifier, request_id, body)

    def worker_question_parameters(request):
        if request.query_params:
            raise WorkerQuestionError("worker_question_parameters_invalid", 422)

    @app.get("/api/task-acceptances")
    def task_acceptance_index(request: Request):
        return task_acceptance.index(acceptance_parameters(request, index=True))

    @app.get("/api/tasks/{identifier}/acceptance")
    def task_acceptance_current(identifier: str, request: Request):
        acceptance_parameters(request)
        return task_acceptance.current(identifier)

    @app.post("/api/tasks/{identifier}/acceptance/preview")
    def task_acceptance_preview(identifier: str, body: AcceptancePreview, request: Request):
        acceptance_parameters(request)
        return task_acceptance.preview(identifier, body)

    @app.post("/api/tasks/{identifier}/acceptance/decisions")
    def task_acceptance_write(identifier: str, body: AcceptanceWrite, request: Request):
        acceptance_parameters(request)
        return task_acceptance.write(identifier, body)

    @app.get("/api/tasks/{identifier}/acceptance/operations/{request_id}")
    def task_acceptance_operation(identifier: str, request_id: str, request: Request):
        acceptance_parameters(request)
        return task_acceptance.operation(identifier, request_id)

    @app.get("/api/tasks/{identifier}/acceptance/history")
    def task_acceptance_history(identifier: str, request: Request):
        return task_acceptance.history(identifier, acceptance_parameters(request, history=True))

    def question_dispatch_parameters(request):
        if request.query_params:
            raise QuestionDispatchError("question_dispatch_parameters_invalid", 422)

    @app.post("/api/tasks/{identifier}/question-dispatches/preview")
    def question_dispatch_preview(identifier: str, body: QuestionDispatchConfig, request: Request):
        question_dispatch_parameters(request)
        return question_dispatch.preview(identifier, body)

    @app.post("/api/tasks/{identifier}/question-dispatches/prepare")
    def question_dispatch_prepare(identifier: str, body: QuestionDispatchPrepare, request: Request):
        question_dispatch_parameters(request)
        return question_dispatch.prepare(identifier, body)

    @app.get("/api/tasks/{identifier}/question-dispatches")
    def question_dispatch_list(identifier: str, request: Request):
        question_dispatch_parameters(request)
        return question_dispatch.read(identifier)

    @app.get("/api/tasks/{identifier}/question-dispatches/{request_id}")
    def question_dispatch_read(identifier: str, request_id: str, request: Request):
        question_dispatch_parameters(request)
        return question_dispatch.read(identifier, request_id)

    @app.post("/api/tasks/{identifier}/question-dispatches/{request_id}/execute")
    def question_dispatch_execute(identifier: str, request_id: str, body: QuestionExecute, request: Request):
        question_dispatch_parameters(request)
        return question_dispatch.execute(identifier, request_id, body)

    @app.post("/api/tasks/{identifier}/question-dispatches/{request_id}/discard")
    def question_dispatch_discard(identifier: str, request_id: str, body: QuestionExecute, request: Request):
        question_dispatch_parameters(request)
        return question_dispatch.discard(identifier, request_id, body)

    @app.get("/api/tasks/{identifier}/question-dispatch-groups/{group_request_id}")
    def question_dispatch_group(identifier: str, group_request_id: str, request: Request):
        question_dispatch_parameters(request)
        return question_dispatch.group(identifier, group_request_id)

    @app.get("/api/tasks/{identifier}/dispatch-questions/{question_id}")
    def dispatch_question_read(identifier: str, question_id: str, request: Request):
        question_dispatch_parameters(request)
        return question_dispatch.question(identifier, question_id)

    @app.post("/api/tasks/{identifier}/dispatch-questions/{question_id}/preview-answer")
    def dispatch_question_preview_answer(identifier: str, question_id: str, body: AnswerPreview, request: Request):
        question_dispatch_parameters(request)
        return question_dispatch.preview_answer(identifier, question_id, body)

    @app.post("/api/tasks/{identifier}/dispatch-questions/{question_id}/prepare-answer")
    def dispatch_question_prepare_answer(identifier: str, question_id: str, body: AnswerPrepare, request: Request):
        question_dispatch_parameters(request)
        return question_dispatch.prepare_answer(identifier, question_id, body)

    @app.post("/api/tasks/{identifier}/dispatch-questions/{question_id}/dismiss")
    def dispatch_question_dismiss(identifier: str, question_id: str, body: QuestionDismiss, request: Request):
        question_dispatch_parameters(request)
        return question_dispatch.dismiss(identifier, question_id, body)

    @app.get("/api/tasks/{identifier}/dispatch-question-dismissals/{request_id}")
    def dispatch_question_dismissal(identifier: str, request_id: str, request: Request):
        question_dispatch_parameters(request)
        return question_dispatch.dismissal(identifier, request_id)

    @app.post("/api/tasks/{identifier}/question-runs/preview")
    def question_run_preview(identifier: str, body: QuestionConfig, request: Request):
        worker_question_parameters(request)
        return worker_questions.preview(identifier, body)

    @app.post("/api/tasks/{identifier}/question-runs/prepare")
    def question_run_prepare(identifier: str, body: QuestionPrepare, request: Request):
        worker_question_parameters(request)
        return worker_questions.prepare(identifier, body)

    @app.get("/api/tasks/{identifier}/question-runs")
    def question_run_list(identifier: str, request: Request):
        worker_question_parameters(request)
        return worker_questions.read(identifier)

    @app.get("/api/tasks/{identifier}/question-runs/{request_id}")
    def question_run_read(identifier: str, request_id: str, request: Request):
        worker_question_parameters(request)
        return worker_questions.read(identifier, request_id)

    @app.post("/api/tasks/{identifier}/question-runs/{request_id}/execute")
    def question_run_execute(identifier: str, request_id: str, body: QuestionExecute, request: Request):
        worker_question_parameters(request)
        return worker_questions.execute(identifier, request_id, body)

    @app.post("/api/tasks/{identifier}/question-runs/{request_id}/discard")
    def question_run_discard(identifier: str, request_id: str, body: QuestionExecute, request: Request):
        worker_question_parameters(request)
        # A known, never-attempted answer/initial job may be discarded.
        if not body.consent:
            raise WorkerQuestionError("worker_question_discard_consent_required", 422)
        with store.transaction() as db:
            row = worker_questions.exact(db, identifier, request_id)
            if row["candidate_hash"] != body.candidate_hash:
                raise WorkerQuestionError("worker_question_candidate_changed")
            if row["state"] == "discarded":
                return worker_questions.read(identifier, request_id)
            if row["state"] != "prepared" or row["outcome_unknown"]:
                raise WorkerQuestionError("worker_question_discard_conflict")
            db.execute("UPDATE question_run_jobs SET state='discarded' WHERE request_id=?", (request_id,))
            store.event(db, "worker_question.discarded", {
                "request_id": request_id, "candidate_hash": body.candidate_hash,
                "execution_authorized": False,
            }, entity_id=request_id, actor="user")
        return worker_questions.read(identifier, request_id)

    @app.post("/api/tasks/{identifier}/questions/{question_id}/preview-answer")
    def question_preview_answer(identifier: str, question_id: str, body: AnswerPreview, request: Request):
        worker_question_parameters(request)
        return worker_questions.preview_answer(identifier, question_id, body)

    @app.post("/api/tasks/{identifier}/questions/{question_id}/prepare-answer")
    def question_prepare_answer(identifier: str, question_id: str, body: AnswerPrepare, request: Request):
        worker_question_parameters(request)
        return worker_questions.prepare_answer(identifier, question_id, body)

    @app.get("/api/tasks/{identifier}/questions/{question_id}")
    def question_read(identifier: str, question_id: str, request: Request):
        worker_question_parameters(request)
        return worker_questions.question(identifier, question_id)

    @app.post("/api/tasks/{identifier}/questions/{question_id}/dismiss")
    def question_dismiss(identifier: str, question_id: str, body: QuestionDismiss, request: Request):
        worker_question_parameters(request)
        return worker_questions.dismiss(identifier, question_id, body)

    @app.get("/api/tasks/{identifier}/question-dismissals/{request_id}")
    def question_dismissal_read(identifier: str, request_id: str, request: Request):
        worker_question_parameters(request)
        return worker_questions.dismissal(identifier, request_id)

    @app.post("/api/tasks/{identifier}/pi-tools/{request_id}/execute")
    def pi_tools_execute(identifier: str, request_id: str, body: PiToolExecute, request: Request):
        pi_tools_parameters(request)
        return pi_tools.execute(identifier, request_id, body)

    @app.post("/api/tasks/{identifier}/pi-tools/{request_id}/discard")
    def pi_tools_discard(identifier: str, request_id: str, body: PiToolExecute, request: Request):
        pi_tools_parameters(request)
        return pi_tools.discard(identifier, request_id, body)

    def coding_parameters(request):
        if request.query_params:
            raise CodingError("coding_parameters_invalid", 422)

    @app.post("/api/tasks/{identifier}/coding/reconciliation/preview")
    def coding_reconciliation_preview(identifier: str, body: CodingConfig, request: Request):
        coding_parameters(request)
        return coding.compare(identifier, body)

    @app.post("/api/tasks/{identifier}/coding/preview")
    async def coding_preview(identifier: str, body: CodingConfig, request: Request):
        coding_parameters(request)
        if body.test_profile == "python-unittest":
            await engine.coding.runner.probe()
        else:
            await engine.coding.runner.probe(body.test_profile)
        return coding.preview(identifier, body)

    @app.post("/api/tasks/{identifier}/coding/prepare")
    async def coding_prepare(identifier: str, body: CodingPrepare, request: Request):
        coding_parameters(request)
        if body.test_profile == "python-unittest":
            await engine.coding.runner.probe()
        else:
            await engine.coding.runner.probe(body.test_profile)
        return coding.prepare(identifier, body)

    @app.get("/api/tasks/{identifier}/coding")
    def coding_prepared(identifier: str, request: Request):
        coding_parameters(request)
        return coding.read(identifier)

    @app.get("/api/tasks/{identifier}/coding/checkpoints")
    def coding_checkpoints(identifier: str, request: Request, page: int = Query(1, ge=1, le=MAX_PAGE)):
        if any(
            key != "page" or len(request.query_params.getlist(key)) != 1
            for key in request.query_params
        ):
            raise CodingError("coding_parameters_invalid", 422)
        return coding.checkpoints(identifier, page)

    @app.get("/api/tasks/{identifier}/coding/reports")
    def coding_reports(identifier: str, request: Request, page: int = Query(1, ge=1, le=MAX_PAGE)):
        if any(key != "page" or len(request.query_params.getlist(key)) != 1 for key in request.query_params):
            raise CodingError("coding_parameters_invalid", 422)
        return coding.reports(identifier, page)

    @app.get("/api/tasks/{identifier}/coding/{request_id}")
    def coding_read(identifier: str, request_id: str, request: Request):
        coding_parameters(request)
        return coding.read(identifier, request_id)

    @app.post("/api/tasks/{identifier}/coding/{request_id}/execute")
    async def coding_execute(identifier: str, request_id: str, body: CodingExecute, request: Request):
        coding_parameters(request)
        job = coding.read(identifier, request_id)
        if job["state"] == "prepared":
            profile = job["candidate"]["snapshot"]["profile"]
            if profile == "python-unittest":
                await engine.coding.runner.probe()
            else:
                await engine.coding.runner.probe(profile)
        return coding.execute(identifier, request_id, body)

    @app.post("/api/tasks/{identifier}/coding/{request_id}/discard")
    def coding_discard(identifier: str, request_id: str, body: CodingExecute, request: Request):
        coding_parameters(request)
        if not body.consent:
            raise CodingError("coding_discard_consent_required", 422)
        return coding.discard(identifier, request_id, body)

    @app.get("/api/tasks/{identifier}/turns")
    def task_turn_list(identifier: str, request: Request, page: int = Query(1, ge=1, le=MAX_PAGE)):
        if any(
            key != "page" or len(request.query_params.getlist(key)) != 1
            for key in request.query_params
        ):
            raise TaskTurnError("task_turn_parameters_invalid", 422)
        return task_turns.list(identifier, page)

    @app.post("/api/tasks/{identifier}/turns", status_code=201)
    def task_turn_save(identifier: str, body: TaskTurnCreate, request: Request):
        if request.query_params:
            raise TaskTurnError("task_turn_parameters_invalid", 422)
        return task_turns.save(identifier, body)

    @app.get("/api/tasks/{identifier}/turns/requests/{request_id}")
    def task_turn_request(identifier: str, request_id: str, request: Request):
        if request.query_params:
            raise TaskTurnError("task_turn_parameters_invalid", 422)
        return task_turns.by_request(identifier, request_id)

    @app.get("/api/tasks/{identifier}/turns/{turn_id}")
    def task_turn_read(identifier: str, turn_id: str, request: Request):
        if request.query_params:
            raise TaskTurnError("task_turn_parameters_invalid", 422)
        return task_turns.read(identifier, turn_id)

    @app.get("/api/tasks/{identifier}/artifacts")
    def task_artifacts(identifier: str, request: Request, page: int = Query(1, ge=1, le=MAX_PAGE)):
        if any(
            key != "page" or len(request.query_params.getlist(key)) != 1
            for key in request.query_params
        ):
            raise TaskTurnError("task_turn_parameters_invalid", 422)
        return task_turns.artifacts(identifier, page)

    @app.post("/api/tasks/{identifier}/turns/{turn_id}/preview")
    def task_turn_preview(identifier: str, turn_id: str, body: TaskTurnPreview, request: Request):
        if request.query_params:
            raise TaskTurnError("task_turn_parameters_invalid", 422)
        return task_turns.preview(identifier, turn_id, body.artifact_refs)

    @app.post("/api/tasks/{identifier}/turns/{turn_id}/prepare")
    def task_turn_prepare(identifier: str, turn_id: str, body: TaskTurnPrepare, request: Request):
        if request.query_params:
            raise TaskTurnError("task_turn_parameters_invalid", 422)
        return task_turns.prepare(identifier, turn_id, body)

    @app.post("/api/tasks/{identifier}/turns/{turn_id}/execute")
    def task_turn_execute(identifier: str, turn_id: str, body: TaskTurnExecute, request: Request):
        if request.query_params:
            raise TaskTurnError("task_turn_parameters_invalid", 422)
        return task_turns.execute(identifier, turn_id, body)

    @app.post("/api/tasks/{identifier}/turns/{turn_id}/discard")
    def task_turn_discard(identifier: str, turn_id: str, body: TaskTurnExecute, request: Request):
        if request.query_params:
            raise TaskTurnError("task_turn_parameters_invalid", 422)
        return task_turns.discard(identifier, turn_id, body)

    @app.get("/api/tasks/{identifier}/detail")
    def task_detail(
        identifier: str,
        request: Request,
        page: int = Query(1, ge=1, le=MAX_PAGE),
        page_size: int = Query(20, ge=20, le=100),
        scope_project_id: str | None = Query(None, min_length=1, max_length=100),
    ):
        allowed = {"page", "page_size", "scope_project_id"}
        if any(
            key not in allowed or len(request.query_params.getlist(key)) != 1
            for key in request.query_params
        ):
            raise TaskDetailError("task_detail_parameters_invalid")
        candidate = parse_task_detail(identifier, scope_project_id, page, page_size)
        return read_task_detail(store.path, candidate)

    @app.post("/api/tasks/{identifier}/runs", status_code=201)
    async def run_create(identifier: str, body: RunCreate):
        if not body.consent:
            raise HTTPException(422, "Confirm sending the exact selected context to the configured models")
        task = store.get("tasks", identifier)
        project = store.get("projects", task["project_id"])
        config = body.model_dump(exclude={"consent", "request_id", "context_hash", "workflow_version"})
        models = {}
        for field in ("coordinator_model", "researcher_model", "reviewer_model"):
            model = store.get("models", config[field])
            if not key_available(model):
                if model.get("kind") == "codex_cli":
                    models[model["id"]] = {**model, "workspace": str(settings.workspace)}
                    continue
                raise HTTPException(422, f"Missing environment key for {model['name']}")
            models[model["id"]] = model
        text, evidence = snapshot(settings.workspace, project, task["files"])
        from .task_plan_scope import current_scope
        with task_plans.reader() as db:
            scope = current_scope(db, identifier)
        if not secrets.compare_digest(body.context_hash, hashlib.sha256(json_bytes(task, project, text, scope)).hexdigest()):
            raise HTTPException(409, "Context changed after preview; inspect and confirm the latest snapshot")
        context = {"text": text, "evidence": evidence, "notes": project["notes"],
                   "goal": task["goal"], "acceptance": task["acceptance"], "models": models,
                   "hash": body.context_hash}
        if scope is not None:
            context["task_plan_scope"] = scope
        try:
            return store.create_run(identifier, body.request_id, config, context, body.workflow_version)
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc

    @app.get("/api/runs/query")
    def run_query(
        request: Request,
        query: str = Query(EMPTY_QUERY, max_length=24000),
        sorts: str = Query("[]", max_length=1024),
        scope_project_id: str | None = Query(None, min_length=1, max_length=100),
        page: int = Query(1, ge=1, le=MAX_PAGE),
        page_size: int = Query(20, ge=20, le=100),
    ):
        allowed = {"query", "sorts", "scope_project_id", "page", "page_size"}
        if any(
            key not in allowed or len(request.query_params.getlist(key)) != 1
            for key in request.query_params
        ):
            raise RunQueryError("run_query_parameters_invalid")
        candidate = parse_run_query(query, sorts, scope_project_id, page, page_size)
        return read_run_page(store.path, candidate)

    @app.get("/api/tasks/{identifier}/work-summary")
    def task_work_progress(identifier: str, request: Request):
        if request.query_params:
            raise WorkSummaryError("task_work_summary_parameters_invalid", 422)
        return task_work_summary.read(identifier)

    @app.get("/api/tasks/{identifier}/recovery-diagnostic")
    def recovery_diagnostic(identifier: str, request: Request):
        if (
            any(key not in {"run_id", "request_id"} or len(request.query_params.getlist(key)) != 1
                for key in request.query_params)
        ):
            raise DiagnosticError("recovery_diagnostic_parameters_invalid", 422)
        return read_diagnostic(
            store.path, identifier, request.query_params.get("run_id"), request.query_params.get("request_id"),
        )

    @app.get("/api/runs/{identifier}")
    async def run_detail(identifier: str):
        run = store.get("runs", identifier)
        execution = resolve_execution(run)
        if execution.mode == "bounded-workers-v1":
            return worker_dispatch.run_detail(identifier, engine.harness_ports.resolve(execution.mode))
        if execution.mode == MODE_QUESTIONS:
            return worker_questions.run_detail(identifier, engine.harness_ports.resolve(execution.mode))
        if execution.mode == MODE_QUESTION_DISPATCH:
            return question_dispatch.run_detail(identifier, engine.harness_ports.resolve(execution.mode))
        task = store.get("tasks", run["task_id"])
        agents = store.list("agents", identifier)
        calls = store.list("calls", identifier)
        artifacts = store.list("artifacts", identifier)
        events = store.events(identifier)
        harness = engine.harness_ports.resolve(execution.mode)
        result = {"run": run, "task": task, "project": store.get("projects", task["project_id"]),
                  "agents": agents, "calls": calls, "artifacts": artifacts, "events": events,
                  "retry_runs": store.retry_children(identifier),
                  "execution": execution.projection(),
                  "harness": harness.describe(run, agents, calls, artifacts, events)}
        return result

    @app.get("/api/runs/{identifier}/events")
    async def run_events(identifier: str, after: int = 0):
        store.get("runs", identifier)
        return {"events": store.events(identifier, max(0, after))}

    @app.get("/api/backends")
    async def backend_list():
        return {"connections": store.list("backend_connections"), "read_only": True}

    @app.post("/api/backends", status_code=201)
    async def backend_configure(body: BackendCreate):
        return backends.configure(body)

    @app.get("/api/backends/{identifier}/health")
    async def backend_health(identifier: str):
        return backends.health(identifier)

    @app.post("/api/backends/{identifier}/check")
    async def backend_check(identifier: str, body: BackendCheck):
        return await backends.check_health(identifier, body.consent)

    @app.post("/api/backends/{identifier}/revoke")
    async def backend_revoke(identifier: str):
        return backends.revoke(identifier)

    @app.get("/api/backends/{identifier}/conversations")
    async def backend_conversations(identifier: str):
        return {"conversations": store.cached_conversations(identifier), "read_only": True}

    @app.post("/api/backends/{identifier}/sync")
    async def backend_sync(identifier: str, body: BackendCheck):
        return await backends.sync_conversations(identifier, body.consent)

    @app.get("/api/conversations/{identifier}/messages")
    async def conversation_messages(identifier: str):
        return store.cached_recent_messages(identifier)

    @app.post("/api/conversations/{identifier}/sync")
    async def conversation_sync(identifier: str, body: BackendCheck):
        return await backends.sync_messages(identifier, body.consent)

    @app.get("/api/runs/{identifier}/retry-preview")
    async def run_retry_preview(identifier: str):
        run = store.get("runs", identifier)
        if run["context"].get("mode") in {"bounded-workers-v1", "question-worker-v1", "question-workers-v1"}:
            raise WorkerDispatchError("worker_dispatch_recovery_unsupported")
        if run.get("run_kind") == "plan_suggestion":
            raise HTTPException(409, "plan_suggestion_recovery_unsupported")
        if run["context"].get("mode") == "coding-v1":
            raise HTTPException(409, "coding_recovery_requires_new_attempt")
        return store.retry_preview(identifier)

    @app.post("/api/runs/{identifier}/retry", status_code=201)
    async def run_retry(identifier: str, body: RunRetry):
        run = store.get("runs", identifier)
        if run["context"].get("mode") in {"bounded-workers-v1", "question-worker-v1", "question-workers-v1"}:
            raise WorkerDispatchError("worker_dispatch_recovery_unsupported")
        if run.get("run_kind") == "plan_suggestion":
            raise HTTPException(409, "plan_suggestion_recovery_unsupported")
        if run["context"].get("mode") == "coding-v1":
            raise HTTPException(409, "coding_recovery_requires_new_attempt")
        if not body.consent:
            raise HTTPException(422, "retry_send_confirmation_required")
        preview = store.retry_preview(identifier)
        config = body.model_dump(exclude={"consent", "acknowledge_replay", "request_id", "snapshot_hash"})
        active_roles = {step["role"] for step in preview["steps"] if step["action"] != "reuse"}
        models = {}
        for role, field in zip(("coordinator", "researcher", "reviewer"), MODEL_FIELDS):
            if role not in active_roles:
                if config[field] != preview["defaults"][field]:
                    raise HTTPException(422, "retry_completed_role_model_locked")
                continue
            model = store.get("models", config[field])
            if not key_available(model):
                raise HTTPException(422, "missing_api_key")
            if model.get("kind") == "codex_cli":
                model = {**model, "workspace": str(settings.workspace)}
            models[model["id"]] = model
        try:
            return store.create_retry(
                identifier, body.request_id, config, models, body.snapshot_hash, body.acknowledge_replay,
            )
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc

    @app.post("/api/runs/{identifier}/recovery-intents")
    async def recovery_intent_prepare(identifier: str, body: RecoveryIntentCreate):
        try:
            return store.prepare_recovery_intent(
                identifier, body.request_id, body.mode, body.snapshot_hash,
                body.config.model_dump() if body.config is not None else None,
            )
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc

    @app.get("/api/runs/{identifier}/recovery-intents")
    async def recovery_intent_list(identifier: str):
        return store.recovery_intents(identifier)

    @app.get("/api/runs/{identifier}/recovery-intents/{request_id}")
    async def recovery_intent_read(identifier: str, request_id: str):
        try:
            return store.recovery_intent(identifier, request_id)
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc

    @app.post("/api/runs/{identifier}/recovery-intents/{request_id}/abandon")
    async def recovery_intent_abandon(identifier: str, request_id: str):
        try:
            return store.abandon_recovery_intent(identifier, request_id)
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc

    @app.post("/api/runs/{identifier}/recovery-intents/{request_id}/execute")
    async def recovery_intent_execute(identifier: str, request_id: str, body: RecoveryIntentExecute):
        if not body.consent:
            raise HTTPException(422, "recovery_intent_consent_required")
        try:
            return store.execute_recovery_intent(
                identifier, request_id, body.acknowledge_replay, settings.workspace,
            )
        except ValueError as exc:
            status = 422 if str(exc) == "retry_replay_confirmation_required" else 409
            raise HTTPException(status, str(exc)) from exc

    @app.post("/api/runs/{identifier}/{action}")
    async def run_control(identifier: str, action: str, body: Resume):
        if action not in {"pause", "cancel", "resume"}:
            raise HTTPException(404, "Action not found")
        run = store.get("runs", identifier)
        if run.get("run_kind") == "plan_suggestion" and action in {"pause", "resume"}:
            raise HTTPException(409, "plan_suggestion_control_unsupported")
        try:
            result = store.control(identifier, action, body.acknowledge_replay)
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc
        if action == "cancel":
            engine.cancel(identifier)
        return result

    @app.post("/api/artifacts/{identifier}/decision")
    async def artifact_decision(identifier: str, body: ArtifactDecision):
        artifact = store.get("artifacts", identifier)
        if artifact["kind"] == "plan_suggestion":
            raise HTTPException(409, "plan_suggestion_review_unsupported")
        store.decide(identifier, body.decision)
        return store.get("artifacts", identifier)

    app.mount("/icons", StaticFiles(directory=root / "design/review-v1/assets/icons"), name="icons")
    app.mount("/styles", StaticFiles(directory=root / "design/review-v2"), name="styles")
    app.mount("/assets", StaticFiles(directory=root / "web"), name="web")

    @app.get("/")
    async def index():
        return FileResponse(root / "web/index.html")

    return app


def json_bytes(task, project, text, task_plan_scope=None):
    import json
    value = [task["goal"], task["acceptance"], project["notes"], text]
    if task_plan_scope is not None:
        value.append(task_plan_scope)
    return json.dumps(value, ensure_ascii=False).encode()
