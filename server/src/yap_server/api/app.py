from __future__ import annotations

import logging
from functools import partial
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import Any, Mapping
from urllib.parse import urlsplit
from uuid import uuid4

from yap_server.api.health import health
from yap_server.auth.purpose_authorization import IdentityAuthorizationService
from .purpose_grant_requests import PurposeGrantRequestMixin
from yap_server.auth import (
    AuthenticatedPrincipal,
    AuthenticationDisabledAuthenticator,
    AuthenticationFailure,
    DevelopmentLoopbackAuthenticator,
    RequestAuthenticator,
)
from yap_server.config import ServerSettings, ensure_private_application_bind
from yap_server.jobs import RecordingJobService
from yap_server.knowledge.terminology_service import TerminologyService

from yap_server.knowledge.knowledge_connections_service import (
    KnowledgeConnectionsService,
)
from .knowledge_connections_requests import KnowledgeConnectionsRequestMixin
from yap_server.knowledge.knowledge_publication_service import (
    KnowledgePublicationService,
    PUBLICATION_PATH,
    ROLLBACK_PATH,
    EMBEDDING_PREPARATION_PATH,
    SOURCE_PREPARATION_PATH,
)
from .knowledge_publication_requests import KnowledgePublicationRequestMixin
from .terminology_requests import TerminologyRequestMixin

from .analyst_answer_requests import (
    AnalystAnswerRequestMixin,
    AnalystAnswerServiceProtocol,
)
from .archivist_ingestion_requests import (
    ArchivistIngestionRequestMixin,
    ArchivistIngestionServiceProtocol,
)
from .curator_proposal_requests import (
    CuratorProposalRequestMixin,
    CuratorProposalServiceProtocol,
)
from .coordinator_bundle_requests import (
    CoordinatorBundleRequestMixin,
    CoordinatorBundleServiceProtocol,
)
from .auditor_report_requests import (
    AuditorReportRequestMixin,
    AuditorReportServiceProtocol,
)
from .http_server import (
    MAX_CONCURRENT_REQUEST_THREADS,
    ThreadingYapHTTPServer,
    server_type,
)
from .job_requests import JobRequestMixin
from .librarian_query_requests import (
    LibrarianQueryRequestMixin,
    LibrarianQueryServiceProtocol,
)
from .student_question_requests import (
    StudentQuestionRequestMixin,
    StudentQuestionServiceProtocol,
)
from .lid_requests import LidPreflightServiceProtocol, LidRequestMixin
from .request_io import (
    BoundedRequestBody,
    REQUEST_IO_TIMEOUT_SECONDS,
    bounded_socket_reader,
    request_deadline,
)
from .responses import ResponseMixin
from .routes import (
    PURPOSE_CONTROL_PATHS,
    ANALYST_ANSWER_PATH,
    ANALYST_ANSWERS_PATH,
    ARCHIVIST_INGESTION_PATH,
    ARCHIVIST_INGESTIONS_PATH,
    CURATOR_PROPOSAL_PATH,
    CURATOR_PROPOSALS_PATH,
    COORDINATOR_BUNDLE_PATH,
    COORDINATOR_BUNDLES_PATH,
    AUDITOR_REPORT_PATH,
    AUDITOR_REPORTS_PATH,
    LID_PREFLIGHT_CANCEL_PATH,
    LID_PREFLIGHT_PATH,
    LIBRARIAN_QUERIES_PATH,
    LIBRARIAN_QUERY_PATH,
    STUDENT_QUESTIONS_PATH,
    STUDENT_QUESTION_PATH,
    SUPPORTED_HTTP_VERSIONS,
    TRANSCRIPT_CORRECTION_PATH,
    TRANSCRIPT_CORRECTIONS_PATH,
    resolve_route,
)
from .transcript_correction_requests import (
    TranscriptCorrectionRequestMixin,
    TranscriptCorrectionServiceProtocol,
)

__all__ = ["MAX_CONCURRENT_REQUEST_THREADS", "create_server", "serve"]


_REQUEST_LOGGER = logging.getLogger("yap_server.requests")


class _HealthRequestHandler(
    PurposeGrantRequestMixin,
    KnowledgePublicationRequestMixin,
    KnowledgeConnectionsRequestMixin,
    TerminologyRequestMixin,
    AuditorReportRequestMixin,
    CoordinatorBundleRequestMixin,
    AnalystAnswerRequestMixin,
    ArchivistIngestionRequestMixin,
    CuratorProposalRequestMixin,
    StudentQuestionRequestMixin,
    LibrarianQueryRequestMixin,
    TranscriptCorrectionRequestMixin,
    LidRequestMixin,
    JobRequestMixin,
    ResponseMixin,
    BaseHTTPRequestHandler,
):
    server_version = "yap-server"
    sys_version = ""
    timeout = REQUEST_IO_TIMEOUT_SECONDS

    def __init__(
        self,
        *args: Any,
        request_logger: logging.Logger,
        request_authenticator: RequestAuthenticator,
        purpose_authorization: IdentityAuthorizationService | None,
        job_service: RecordingJobService | None,
        lid_preflight_service: LidPreflightServiceProtocol | None,
        librarian_query_service: LibrarianQueryServiceProtocol | None,
        student_question_service: StudentQuestionServiceProtocol | None,
        archivist_ingestion_service: ArchivistIngestionServiceProtocol | None,
        curator_proposal_service: CuratorProposalServiceProtocol | None,
        analyst_answer_service: AnalystAnswerServiceProtocol | None,
        coordinator_bundle_service: CoordinatorBundleServiceProtocol | None,
        auditor_report_service: AuditorReportServiceProtocol | None,
        transcript_correction_service: TranscriptCorrectionServiceProtocol | None,
        knowledge_connections_service: KnowledgeConnectionsService | None,
        knowledge_publication_service: KnowledgePublicationService | None,
        terminology_service: TerminologyService | None,
        live_streaming: bool,
        asr_capabilities: Mapping[str, object] | None,
        **kwargs: Any,
    ) -> None:
        self._request_logger = request_logger
        self._request_authenticator = request_authenticator
        self._purpose_authorization = purpose_authorization
        self._principal: AuthenticatedPrincipal | None = None
        self._job_service = job_service
        self._lid_preflight_service = lid_preflight_service
        self._librarian_query_service = librarian_query_service
        self._student_question_service = student_question_service
        self._archivist_ingestion_service = archivist_ingestion_service
        self._curator_proposal_service = curator_proposal_service
        self._analyst_answer_service = analyst_answer_service
        self._coordinator_bundle_service = coordinator_bundle_service
        self._auditor_report_service = auditor_report_service
        self._transcript_correction_service = transcript_correction_service
        self._knowledge_connections_service = knowledge_connections_service
        self._knowledge_publication_service = knowledge_publication_service
        self._terminology_service = terminology_service
        self._live_streaming = live_streaming
        self._asr_capabilities = asr_capabilities
        self._request_id = f"req-{uuid4().hex}"
        self._request_logged = False
        self._request_route = "unresolved"
        self._request_body = BoundedRequestBody(self)
        self.requestline = ""
        self.request_version = ""
        self.command = ""
        super().__init__(*args, **kwargs)

    def setup(self) -> None:
        deadline = request_deadline()
        super().setup()
        original_rfile = self.rfile
        self.rfile = bounded_socket_reader(self.connection, deadline)
        original_rfile.close()

    def do_GET(self) -> None:
        self._dispatch()

    def do_POST(self) -> None:
        self._dispatch()

    def do_PUT(self) -> None:
        self._dispatch()

    def do_DELETE(self) -> None:
        self._dispatch()

    def do_CONNECT(self) -> None:
        self._dispatch()

    def do_PATCH(self) -> None:
        self._dispatch()

    def do_HEAD(self) -> None:
        self._dispatch()

    def do_OPTIONS(self) -> None:
        self._dispatch()

    def do_TRACE(self) -> None:
        self._dispatch()

    def _dispatch(self) -> None:
        if self.request_version not in SUPPORTED_HTTP_VERSIONS:
            self._send_version_not_supported()
            return

        if not self._request_size_is_allowed():
            return

        try:
            path = urlsplit(self.path).path
        except ValueError:
            self._send_error(
                HTTPStatus.BAD_REQUEST,
                code="INVALID_REQUEST_TARGET",
                message="Request target is invalid.",
            )
            return
        route = resolve_route(path)
        if route is None:
            self._send_error(
                HTTPStatus.NOT_FOUND,
                code="NOT_FOUND",
                message="Route not found.",
            )
            return

        self._request_route, allowed_methods = route
        if self.command not in allowed_methods:
            self._send_error(
                HTTPStatus.METHOD_NOT_ALLOWED,
                code="METHOD_NOT_ALLOWED",
                message="Method not allowed for this route.",
                headers={"Allow": ", ".join(sorted(allowed_methods))},
            )
            return

        if path == "/v1/health":
            self._send_json(
                HTTPStatus.OK,
                health(
                    live_streaming=self._live_streaming,
                    batch_jobs=self._job_service is not None,
                    authentication_required=(
                        self._request_authenticator.authentication_required
                    ),
                    transcript_correction=(
                        self._transcript_correction_service is not None
                    ),
                    librarian_queries=(self._librarian_query_service is not None),
                    student_questions=(self._student_question_service is not None),
                    archivist_ingestions=(
                        self._archivist_ingestion_service is not None
                    ),
                    curator_proposals=(self._curator_proposal_service is not None),
                    analyst_answers=(self._analyst_answer_service is not None),
                    coordinator_bundles=(self._coordinator_bundle_service is not None),
                    auditor_reports=(self._auditor_report_service is not None),
                    knowledge_connections=(
                        self._knowledge_connections_service is not None
                    ),
                    personal_terminology=(self._terminology_service is not None),
                    knowledge_rebuild=(self._knowledge_publication_service is not None),
                ),
            )
            return

        if not self._authenticate_request():
            return

        if path in PURPOSE_CONTROL_PATHS:
            if self._purpose_authorization is None:
                self._send_error(HTTPStatus.NOT_IMPLEMENTED, code="NOT_IMPLEMENTED",
                                 message="Organization purpose control is not configured.")
                return
            self._dispatch_purpose_grant(path)
            return

        if path in {
            PUBLICATION_PATH,
            SOURCE_PREPARATION_PATH,
            ROLLBACK_PATH,
            EMBEDDING_PREPARATION_PATH,
        }:
            if self._knowledge_publication_service is None:
                self._send_error(
                    HTTPStatus.NOT_IMPLEMENTED,
                    code="NOT_IMPLEMENTED",
                    message="Knowledge publication is not configured.",
                )
                return
            self._dispatch_knowledge_publication_request()
            return

        if path in {
            "/v1/knowledge/concepts",
            "/v1/knowledge/connections",
            "/v1/knowledge/connection-proposal",
            "/v1/knowledge/connection-proposals",
        }:
            if self._knowledge_connections_service is None:
                self._send_error(
                    HTTPStatus.NOT_IMPLEMENTED,
                    code="NOT_IMPLEMENTED",
                    message="Knowledge connections are not configured.",
                )
                return
            self._dispatch_knowledge_connections_request(path)
            return

        if path == "/v1/terminology" or path.startswith("/v1/terminology/"):
            if self._terminology_service is None:
                self._send_error(
                    HTTPStatus.NOT_IMPLEMENTED,
                    code="NOT_IMPLEMENTED",
                    message="Terminology is not configured.",
                )
                return
            self._dispatch_terminology_request(path)
            return

        if path == "/v1/asr/capabilities":
            if self._asr_capabilities is None:
                self._send_error(
                    HTTPStatus.NOT_IMPLEMENTED,
                    code="NOT_IMPLEMENTED",
                    message="ASR capabilities are not configured.",
                )
                return
            self._send_json(HTTPStatus.OK, self._asr_capabilities)
            return

        is_lid_route = (
            path == LID_PREFLIGHT_PATH
            or LID_PREFLIGHT_CANCEL_PATH.fullmatch(path) is not None
        )
        if is_lid_route:
            if self._lid_preflight_service is None:
                self._send_error(
                    HTTPStatus.NOT_IMPLEMENTED,
                    code="NOT_IMPLEMENTED",
                    message="LID preflight is not configured.",
                )
                return
            self._dispatch_lid_request(path)
            return

        is_transcript_correction_route = (
            path == TRANSCRIPT_CORRECTIONS_PATH
            or TRANSCRIPT_CORRECTION_PATH.fullmatch(path) is not None
        )
        if is_transcript_correction_route:
            if self._transcript_correction_service is None:
                self._send_error(
                    HTTPStatus.NOT_IMPLEMENTED,
                    code="NOT_IMPLEMENTED",
                    message="Transcript correction is not configured.",
                )
                return
            self._dispatch_transcript_correction_request(path)
            return

        is_librarian_query_route = (
            path == LIBRARIAN_QUERIES_PATH
            or LIBRARIAN_QUERY_PATH.fullmatch(path) is not None
        )
        if is_librarian_query_route:
            if self._librarian_query_service is None:
                self._send_error(
                    HTTPStatus.NOT_IMPLEMENTED,
                    code="NOT_IMPLEMENTED",
                    message="Knowledge queries are not configured.",
                )
                return
            self._dispatch_librarian_query_request(path)
            return

        is_student_question_route = (
            path == STUDENT_QUESTIONS_PATH
            or STUDENT_QUESTION_PATH.fullmatch(path) is not None
        )
        if is_student_question_route:
            if self._student_question_service is None:
                self._send_error(
                    HTTPStatus.NOT_IMPLEMENTED,
                    code="NOT_IMPLEMENTED",
                    message="Learning questions are not configured.",
                )
                return
            self._dispatch_student_question_request(path)
            return

        is_archivist_ingestion_route = (
            path == ARCHIVIST_INGESTIONS_PATH
            or ARCHIVIST_INGESTION_PATH.fullmatch(path) is not None
        )
        if is_archivist_ingestion_route:
            if self._archivist_ingestion_service is None:
                self._send_error(
                    HTTPStatus.NOT_IMPLEMENTED,
                    code="NOT_IMPLEMENTED",
                    message="Knowledge staging is not configured.",
                )
                return
            self._dispatch_archivist_ingestion_request(path)
            return

        is_curator_proposal_route = (
            path == CURATOR_PROPOSALS_PATH
            or CURATOR_PROPOSAL_PATH.fullmatch(path) is not None
        )
        if is_curator_proposal_route:
            if self._curator_proposal_service is None:
                self._send_error(
                    HTTPStatus.NOT_IMPLEMENTED,
                    code="NOT_IMPLEMENTED",
                    message="Knowledge proposals are not configured.",
                )
                return
            self._dispatch_curator_proposal_request(path)
            return

        is_analyst_answer_route = (
            path == ANALYST_ANSWERS_PATH
            or ANALYST_ANSWER_PATH.fullmatch(path) is not None
        )
        if is_analyst_answer_route:
            if self._analyst_answer_service is None:
                self._send_error(
                    HTTPStatus.NOT_IMPLEMENTED,
                    code="NOT_IMPLEMENTED",
                    message="Cited answers are not configured.",
                )
                return
            self._dispatch_analyst_answer_request(path)
            return

        is_coordinator_bundle_route = (
            path == COORDINATOR_BUNDLES_PATH
            or COORDINATOR_BUNDLE_PATH.fullmatch(path) is not None
        )
        if is_coordinator_bundle_route:
            if self._coordinator_bundle_service is None:
                self._send_error(
                    HTTPStatus.NOT_IMPLEMENTED,
                    code="NOT_IMPLEMENTED",
                    message="Coordination bundles are not configured.",
                )
                return
            self._dispatch_coordinator_bundle_request(path)
            return

        is_auditor_report_route = (
            path == AUDITOR_REPORTS_PATH
            or AUDITOR_REPORT_PATH.fullmatch(path) is not None
        )
        if is_auditor_report_route:
            if self._auditor_report_service is None:
                self._send_error(
                    HTTPStatus.NOT_IMPLEMENTED,
                    code="NOT_IMPLEMENTED",
                    message="Audit reports are not configured.",
                )
                return
            self._dispatch_auditor_report_request(path)
            return

        if self._job_service is not None and path != "/v1/live":
            self._dispatch_job_request(path)
            return

        self._send_error(
            HTTPStatus.NOT_IMPLEMENTED,
            code="NOT_IMPLEMENTED",
            message="This route is unavailable in the active runtime profile.",
        )

    def _authenticate_request(self) -> bool:
        authorization_values = self.headers.get_all("Authorization") or []
        try:
            if len(authorization_values) > 1:
                raise AuthenticationFailure.invalid()
            self._principal = self._request_authenticator.authenticate(
                authorization_values[0] if authorization_values else None
            )
        except AuthenticationFailure as error:
            headers = (
                {"WWW-Authenticate": error.challenge}
                if error.challenge is not None
                else None
            )
            self._send_error(
                error.status,
                code=error.code,
                message=error.message,
                retryable=error.retryable,
                headers=headers,
            )
            return False
        return True


def create_server(
    settings: ServerSettings,
    *,
    logger: logging.Logger | None = None,
    request_authenticator: RequestAuthenticator | None = None,
    purpose_authorization: IdentityAuthorizationService | None = None,
    job_service: RecordingJobService | None = None,
    lid_preflight_service: LidPreflightServiceProtocol | None = None,
    librarian_query_service: LibrarianQueryServiceProtocol | None = None,
    student_question_service: StudentQuestionServiceProtocol | None = None,
    archivist_ingestion_service: ArchivistIngestionServiceProtocol | None = None,
    curator_proposal_service: CuratorProposalServiceProtocol | None = None,
    analyst_answer_service: AnalystAnswerServiceProtocol | None = None,
    coordinator_bundle_service: CoordinatorBundleServiceProtocol | None = None,
    auditor_report_service: AuditorReportServiceProtocol | None = None,
    transcript_correction_service: TranscriptCorrectionServiceProtocol | None = None,
    knowledge_connections_service: KnowledgeConnectionsService | None = None,
    knowledge_publication_service: KnowledgePublicationService | None = None,
    terminology_service: TerminologyService | None = None,
    live_streaming: bool = False,
    asr_capabilities: Mapping[str, object] | None = None,
) -> HTTPServer:
    ensure_private_application_bind(settings.host)
    if live_streaming and not settings.authentication.required:
        raise ValueError("live streaming requires organization authentication")
    if purpose_authorization is not None and not settings.authentication.required:
        raise ValueError("purpose control requires organization authentication")
    if (
        knowledge_connections_service is not None
        and not settings.authentication.required
    ):
        raise ValueError("knowledge connections require organization authentication")
    if (
        knowledge_publication_service is not None
        and not settings.authentication.required
    ):
        raise ValueError("knowledge publication requires organization authentication")
    if terminology_service is not None and not settings.authentication.required:
        raise ValueError("personal terminology requires organization authentication")
    request_logger = logger or _REQUEST_LOGGER
    if request_authenticator is None:
        if settings.authentication.required:
            raise ValueError("authenticated team mode requires a request authenticator")
        active_authenticator: RequestAuthenticator
        if settings.authentication.development_enabled:
            active_authenticator = DevelopmentLoopbackAuthenticator()
        else:
            active_authenticator = AuthenticationDisabledAuthenticator()
    else:
        active_authenticator = request_authenticator
        if (
            active_authenticator.authentication_required
            != settings.authentication.authentication_required
        ):
            raise ValueError(
                "request authenticator does not match the server authentication mode"
            )
        if (
            settings.authentication.required
            and not active_authenticator.principal_access_enforced
        ):
            raise ValueError(
                "authenticated team mode requires principal access enforcement"
            )
    handler = partial(
        _HealthRequestHandler,
        request_logger=request_logger,
        request_authenticator=active_authenticator,
        purpose_authorization=purpose_authorization,
        job_service=job_service,
        lid_preflight_service=lid_preflight_service,
        librarian_query_service=librarian_query_service,
        student_question_service=student_question_service,
        archivist_ingestion_service=archivist_ingestion_service,
        curator_proposal_service=curator_proposal_service,
        analyst_answer_service=analyst_answer_service,
        coordinator_bundle_service=coordinator_bundle_service,
        auditor_report_service=auditor_report_service,
        transcript_correction_service=transcript_correction_service,
        knowledge_connections_service=knowledge_connections_service,
        knowledge_publication_service=knowledge_publication_service,
        terminology_service=terminology_service,
        live_streaming=live_streaming,
        asr_capabilities=asr_capabilities,
    )
    server = server_type(
        settings.host,
        threaded=(
            job_service is not None
            or purpose_authorization is not None
            or lid_preflight_service is not None
            or librarian_query_service is not None
            or student_question_service is not None
            or archivist_ingestion_service is not None
            or curator_proposal_service is not None
            or analyst_answer_service is not None
            or coordinator_bundle_service is not None
            or auditor_report_service is not None
            or transcript_correction_service is not None
            or knowledge_connections_service is not None
            or knowledge_publication_service is not None
            or terminology_service is not None
        ),
    )((settings.host, settings.port), handler)
    server._request_error_logger = request_logger
    if isinstance(server, ThreadingYapHTTPServer):
        server._job_service_for_maintenance = job_service
    return server


def serve(
    settings: ServerSettings,
    *,
    job_service: RecordingJobService | None = None,
    request_authenticator: RequestAuthenticator | None = None,
    purpose_authorization: IdentityAuthorizationService | None = None,
    lid_preflight_service: LidPreflightServiceProtocol | None = None,
    librarian_query_service: LibrarianQueryServiceProtocol | None = None,
    student_question_service: StudentQuestionServiceProtocol | None = None,
    archivist_ingestion_service: ArchivistIngestionServiceProtocol | None = None,
    curator_proposal_service: CuratorProposalServiceProtocol | None = None,
    analyst_answer_service: AnalystAnswerServiceProtocol | None = None,
    coordinator_bundle_service: CoordinatorBundleServiceProtocol | None = None,
    auditor_report_service: AuditorReportServiceProtocol | None = None,
    transcript_correction_service: TranscriptCorrectionServiceProtocol | None = None,
    knowledge_connections_service: KnowledgeConnectionsService | None = None,
    knowledge_publication_service: KnowledgePublicationService | None = None,
    terminology_service: TerminologyService | None = None,
    live_streaming: bool = False,
    asr_capabilities: Mapping[str, object] | None = None,
) -> None:
    with create_server(
        settings,
        request_authenticator=request_authenticator,
        purpose_authorization=purpose_authorization,
        job_service=job_service,
        lid_preflight_service=lid_preflight_service,
        librarian_query_service=librarian_query_service,
        student_question_service=student_question_service,
        archivist_ingestion_service=archivist_ingestion_service,
        curator_proposal_service=curator_proposal_service,
        analyst_answer_service=analyst_answer_service,
        coordinator_bundle_service=coordinator_bundle_service,
        auditor_report_service=auditor_report_service,
        transcript_correction_service=transcript_correction_service,
        knowledge_connections_service=knowledge_connections_service,
        knowledge_publication_service=knowledge_publication_service,
        terminology_service=terminology_service,
        live_streaming=live_streaming,
        asr_capabilities=asr_capabilities,
    ) as server:
        server.serve_forever()
