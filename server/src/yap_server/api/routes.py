import re

_PATH_ID = r"[A-Za-z0-9_-]+"
_LID_REQUEST_ID = r"[A-Za-z0-9][A-Za-z0-9._-]{0,127}"
_LIBRARIAN_QUERY_ID = r"librarian-query-[0-9a-f]{32}"
_STUDENT_QUESTION_ID = r"student-question-[0-9a-f]{32}"
_ARCHIVIST_INGESTION_ID = r"archivist-ingestion-[0-9a-f]{32}"
_CURATOR_PROPOSAL_ID = r"curator-proposal-[0-9a-f]{32}"
_ANALYST_ANSWER_ID = r"analyst-answer-[0-9a-f]{32}"
_COORDINATOR_BUNDLE_ID = r"coordinator-bundle-[0-9a-f]{32}"
_AUDITOR_REPORT_ID = r"auditor-report-[0-9a-f]{32}"
LID_PREFLIGHT_PATH = "/v1/lid/preflight"
LID_PREFLIGHT_CANCEL_PATH = re.compile(
    rf"^/v1/lid/preflights/(?P<request_id>{_LID_REQUEST_ID})$"
)
TRANSCRIPT_CORRECTIONS_PATH = "/v1/transcript-corrections"
TRANSCRIPT_CORRECTION_PATH = re.compile(
    rf"^/v1/transcript-corrections/(?P<request_id>{_LID_REQUEST_ID})$"
)
LIBRARIAN_QUERIES_PATH = "/v1/librarian-queries"
LIBRARIAN_QUERY_PATH = re.compile(
    rf"^/v1/librarian-queries/(?P<request_id>{_LIBRARIAN_QUERY_ID})$"
)
STUDENT_QUESTIONS_PATH = "/v1/student-questions"
STUDENT_QUESTION_PATH = re.compile(
    rf"^/v1/student-questions/(?P<request_id>{_STUDENT_QUESTION_ID})$"
)
ARCHIVIST_INGESTIONS_PATH = "/v1/archivist-ingestions"
ARCHIVIST_INGESTION_PATH = re.compile(
    rf"^/v1/archivist-ingestions/(?P<request_id>{_ARCHIVIST_INGESTION_ID})$"
)
CURATOR_PROPOSALS_PATH = "/v1/curator-proposals"
CURATOR_PROPOSAL_PATH = re.compile(
    rf"^/v1/curator-proposals/(?P<request_id>{_CURATOR_PROPOSAL_ID})$"
)
ANALYST_ANSWERS_PATH = "/v1/analyst-answers"
ANALYST_ANSWER_PATH = re.compile(
    rf"^/v1/analyst-answers/(?P<request_id>{_ANALYST_ANSWER_ID})$"
)
COORDINATOR_BUNDLES_PATH = "/v1/coordinator-bundles"
COORDINATOR_BUNDLE_PATH = re.compile(
    rf"^/v1/coordinator-bundles/(?P<request_id>{_COORDINATOR_BUNDLE_ID})$"
)
AUDITOR_REPORTS_PATH = "/v1/auditor-reports"
AUDITOR_REPORT_PATH = re.compile(
    rf"^/v1/auditor-reports/(?P<request_id>{_AUDITOR_REPORT_ID})$"
)
JOB_PATH = re.compile(rf"^/v1/jobs/(?P<job_id>{_PATH_ID})$")
RESULT_PATH = re.compile(rf"^/v1/jobs/(?P<job_id>{_PATH_ID})/result$")
SPEAKER_RESULT_PATH = re.compile(rf"^/v1/jobs/(?P<job_id>{_PATH_ID})/speaker-result$")
CHUNK_PATH = re.compile(
    rf"^/v1/jobs/(?P<job_id>{_PATH_ID})/chunks/"
    rf"(?P<track_id>{_PATH_ID})/(?P<sequence_start>[0-9]+)-"
    rf"(?P<sequence_end>[0-9]+)$"
)
COMMIT_PATH = re.compile(rf"^/v1/jobs/(?P<job_id>{_PATH_ID})/commit$")
STAGES_PATH = re.compile(rf"^/v1/jobs/(?P<job_id>{_PATH_ID})/stages$")
STAGE_RETRY_PATH = re.compile(
    rf"^/v1/jobs/(?P<job_id>{_PATH_ID})/stages/"
    rf"(?P<stage>asr|alignment|result_publication)/retry$"
)

SUPPORTED_HTTP_VERSIONS = frozenset({"HTTP/1.0", "HTTP/1.1"})
PURPOSE_GRANT_PATH = "/v1/identity/purpose-grants/grant"
PURPOSE_INSPECT_PATH = "/v1/identity/purpose-grants/inspect"
PURPOSE_REVOKE_PATH = "/v1/identity/purpose-grants/revoke"
PURPOSE_CONTROL_PATHS = frozenset({PURPOSE_GRANT_PATH, PURPOSE_INSPECT_PATH, PURPOSE_REVOKE_PATH})
TERMINOLOGY_PATH = "/v1/terminology"
TERMINOLOGY_SCOPES_PATH = "/v1/terminology/scopes"
TERMINOLOGY_RECORD_PATH = re.compile(
    r"^/v1/terminology/(?P<record_id>[A-Za-z0-9][A-Za-z0-9._:%-]{0,383})$"
)


_GET = frozenset({"GET"})
_POST = frozenset({"POST"})
_PUT = frozenset({"PUT"})
_DELETE = frozenset({"DELETE"})
_READ_OR_CREATE = _GET | _POST
_READ_OR_DELETE = _GET | _DELETE

_STATIC_METHODS = {
    "/v1/health": _GET,
    "/v1/asr/capabilities": _GET,
    "/v1/jobs": _POST,
    "/v1/live": _GET,
    LID_PREFLIGHT_PATH: _POST,
    TRANSCRIPT_CORRECTIONS_PATH: _POST,
    LIBRARIAN_QUERIES_PATH: _POST,
    STUDENT_QUESTIONS_PATH: _POST,
    ARCHIVIST_INGESTIONS_PATH: _POST,
    CURATOR_PROPOSALS_PATH: _POST,
    ANALYST_ANSWERS_PATH: _POST,
    COORDINATOR_BUNDLES_PATH: _POST,
    AUDITOR_REPORTS_PATH: _POST,
    TERMINOLOGY_PATH: _READ_OR_CREATE,
    TERMINOLOGY_SCOPES_PATH: _GET,
    "/v1/knowledge/rollbacks": _POST,
    "/v1/knowledge/embedding-preparations": _POST,
    "/v1/knowledge/concepts": _GET,
    "/v1/knowledge/connections": _GET,
    "/v1/knowledge/connection-proposals": _GET,
    "/v1/knowledge/connection-proposal": _READ_OR_DELETE,
    "/v1/knowledge/publications": _READ_OR_CREATE,
    "/v1/knowledge/source-preparations": _READ_OR_CREATE,
    **dict.fromkeys(PURPOSE_CONTROL_PATHS, _POST),
}

_DYNAMIC_ROUTES = (
    (JOB_PATH, "/v1/jobs/{jobId}", _READ_OR_DELETE),
    (STAGES_PATH, "/v1/jobs/{jobId}/stages", _GET),
    (STAGE_RETRY_PATH, "/v1/jobs/{jobId}/stages/{stage}/retry", _POST),
    (RESULT_PATH, "/v1/jobs/{jobId}/result", _GET),
    (SPEAKER_RESULT_PATH, "/v1/jobs/{jobId}/speaker-result", _GET),
    (CHUNK_PATH, "/v1/jobs/{jobId}/chunks/{trackId}/{sequenceStart}-{sequenceEnd}", _PUT),
    (COMMIT_PATH, "/v1/jobs/{jobId}/commit", _POST),
    (LID_PREFLIGHT_CANCEL_PATH, "/v1/lid/preflights/{requestId}", _DELETE),
    (TRANSCRIPT_CORRECTION_PATH, "/v1/transcript-corrections/{requestId}", _READ_OR_DELETE),
    (LIBRARIAN_QUERY_PATH, "/v1/librarian-queries/{requestId}", _READ_OR_DELETE),
    (STUDENT_QUESTION_PATH, "/v1/student-questions/{requestId}", _READ_OR_DELETE),
    (ARCHIVIST_INGESTION_PATH, "/v1/archivist-ingestions/{requestId}", _READ_OR_DELETE),
    (CURATOR_PROPOSAL_PATH, "/v1/curator-proposals/{requestId}", _READ_OR_DELETE),
    (ANALYST_ANSWER_PATH, "/v1/analyst-answers/{requestId}", _READ_OR_DELETE),
    (COORDINATOR_BUNDLE_PATH, "/v1/coordinator-bundles/{requestId}", _READ_OR_DELETE),
    (AUDITOR_REPORT_PATH, "/v1/auditor-reports/{requestId}", _READ_OR_DELETE),
    (TERMINOLOGY_RECORD_PATH, "/v1/terminology/{recordId}", _READ_OR_DELETE | _PUT),
)


def resolve_route(path: str) -> tuple[str, frozenset[str]] | None:
    """Return the registered path template and allowed methods."""
    methods = _STATIC_METHODS.get(path)
    if methods is not None:
        return path, methods
    for pattern, template, methods in _DYNAMIC_ROUTES:
        if pattern.fullmatch(path):
            return template, methods
    return None
