use super::*;

// Produced by the server's AuditorReportJobView.to_wire() with two findings.
const SERVER_REPORT: &[u8] =
    include_bytes!("../../../../tests/fixtures/auditor-server-report.json");

#[test]
fn complete_server_report_is_accepted_within_the_requested_finding_limit() {
    let view = decode_job_view(SERVER_REPORT.to_vec()).unwrap();
    let request =
        AuditorRequest::new("Helios release limit".into(), 2, Some("d".repeat(64))).unwrap();
    assert!(view.matches_request(&request));
    let narrower = AuditorRequest::new("Helios release limit".into(), 1, None).unwrap();
    assert!(!view.matches_request(&narrower));
}

#[test]
fn tampered_report_hash_review_flags_and_finding_shape_fail_closed() {
    let server_report = decode_job_view(SERVER_REPORT.to_vec())
        .unwrap()
        .report
        .unwrap();
    let mut report = server_report.clone();
    report.report_sha256 = "f".repeat(64);
    assert!(!report.is_valid());

    let mut report = server_report.clone();
    report.requires_review = false;
    assert!(!report.is_valid());

    let mut report = server_report.clone();
    report.findings[0].citations.pop();
    assert!(!report.is_valid());

    let mut report = server_report;
    report.findings[0].summary = "Model-authored prose".into();
    assert!(!report.is_valid());
}

#[test]
fn request_and_identifier_bounds_are_exact() {
    assert!(matches!(
        AuditorRequest::new("   ".into(), 1, None),
        Err(AuditorClientError::InvalidRequest)
    ));
    assert!(matches!(
        AuditorRequest::new("Review this.".into(), 6, None),
        Err(AuditorClientError::InvalidRequest)
    ));
    assert!(valid_product_request_id(&format!(
        "auditor-report-{}",
        "a".repeat(32)
    )));
    assert!(!valid_product_request_id(&format!(
        "auditor-report-{}",
        "g".repeat(32)
    )));
}
