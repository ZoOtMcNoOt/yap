use super::RecordingLanguageDecision;

#[test]
fn wire_decision_rejects_an_unrecognized_language_disposition() {
    let request = serde_json::json!({
        "mode": "fixed",
        "languageBcp47": "en-US",
        "disposition": "unconfirmed"
    });

    assert!(serde_json::from_value::<RecordingLanguageDecision>(request).is_err());
}
