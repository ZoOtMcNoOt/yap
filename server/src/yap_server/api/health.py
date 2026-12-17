from yap_server.schemas import HealthView, ServerCapabilities


_HEALTH_VIEW = HealthView(
    service="yap-server",
    status="ok",
    api_version="1",
    auth="not_configured",
    capabilities=ServerCapabilities(
        batch_jobs=False,
        live_streaming=False,
        job_status=False,
        transcript_correction=False,
        librarian_queries=False,
        student_questions=False,
        archivist_ingestions=False,
        curator_proposals=False,
        analyst_answers=False,
        coordinator_bundles=False,
        auditor_reports=False,
        knowledge_connections=False,
        knowledge_rebuild=False,
        personal_terminology=False,
    ),
)


def health(
    *,
    live_streaming: bool = False,
    batch_jobs: bool = False,
    authentication_required: bool = False,
    transcript_correction: bool = False,
    librarian_queries: bool = False,
    student_questions: bool = False,
    archivist_ingestions: bool = False,
    curator_proposals: bool = False,
    analyst_answers: bool = False,
    coordinator_bundles: bool = False,
    auditor_reports: bool = False,
    knowledge_connections: bool = False,
    knowledge_rebuild: bool = False,
    personal_terminology: bool = False,
) -> dict[str, object]:
    if live_streaming and not authentication_required:
        raise ValueError("live streaming requires authenticated inference")
    if (
        not batch_jobs
        and not authentication_required
        and not transcript_correction
        and not librarian_queries
        and not student_questions
        and not archivist_ingestions
        and not curator_proposals
        and not analyst_answers
        and not coordinator_bundles
        and not auditor_reports
        and not knowledge_rebuild
        and not knowledge_connections
        and not personal_terminology
    ):
        return _HEALTH_VIEW.to_wire()
    return HealthView(
        service="yap-server",
        status="ok",
        api_version="1",
        auth="required" if authentication_required else "not_configured",
        capabilities=ServerCapabilities(
            batch_jobs=batch_jobs,
            live_streaming=live_streaming,
            job_status=batch_jobs,
            transcript_correction=transcript_correction,
            librarian_queries=librarian_queries,
            student_questions=student_questions,
            archivist_ingestions=archivist_ingestions,
            curator_proposals=curator_proposals,
            analyst_answers=analyst_answers,
            coordinator_bundles=coordinator_bundles,
            auditor_reports=auditor_reports,
            knowledge_connections=knowledge_connections,
            knowledge_rebuild=knowledge_rebuild,
            personal_terminology=personal_terminology,
        ),
    ).to_wire()
