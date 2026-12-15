#[cfg(feature = "wdio")]
mod build_identity;
mod history;
mod live;
mod replay;
mod setup;

pub(crate) fn register(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    let job_resources = std::sync::Arc::new(
        crate::jobs::RecordingJobResources::open_default()
            .expect("recording job resources must open before commands are registered"),
    );
    let recording_jobs = crate::jobs::commands::RecordingJobs::from_default_resources(
        std::sync::Arc::clone(&job_resources),
    );
    let remote_job_drain = crate::jobs::RemoteJobDrain::from_resources(job_resources)
        .expect("remote recording drain must initialize before commands are registered");
    let builder = builder
        .manage(crate::media_protocol::MediaOwner::new())
        .manage(crate::live::hotkey_commands::HotkeyEnrollmentGate::default())
        .manage(history::HistoryCatalogOwner::open_default())
        .manage(replay::ReplayOwner::default())
        .manage(recording_jobs)
        .manage(remote_job_drain)
        .manage(crate::analyst_answer::AnalystAnswerOwner::new())
        .manage(crate::coordinator_bundle::CoordinatorBundleOwner::new())
        .manage(crate::auditor_report::AuditorReportOwner::new())
        .manage(crate::librarian_query::LibrarianQueryOwner::new())
        .manage(crate::student_question::StudentQuestionOwner::new())
        .manage(crate::curator_proposal::CuratorProposalOwner::new())
        .manage(crate::archivist_ingestion::ArchivistIngestionOwner::new())
        .manage(crate::transcript_correction::TranscriptCorrectionOwner::new())
        .manage(crate::server_connector::ServerConnector::new());
    builder.invoke_handler(tauri::generate_handler![
        setup::setup_status,
        crate::language_preferences::desktop::primary_language_status,
        crate::language_preferences::desktop::confirm_primary_language,
        crate::language_preferences::desktop::local_dictation_languages,
        crate::language_preferences::live_routing::desktop::live_language_routing_status,
        crate::language_preferences::live_routing::desktop::set_live_language_routing,
        history::history_catalog,
        replay::prepare_saved_dictation,
        replay::transcribe_saved_dictation,
        replay::cancel_saved_dictation,
        replay::export_saved_dictation_preview,
        history::history_speaker_transcript,
        history::history_speaker_playback_timeline,
        history::history_original_word_position,
        history::history_choose_original_playback,
        history::history_hide_native,
        history::history_language_label_review,
        history::history_append_language_label_correction,
        crate::server_connector::server_connection_status,
        crate::server_connector::refresh_server_connection,
        crate::server_connector::server_asr_capabilities,
        crate::server_connector::probe_local_server,
        crate::server_connector::server_settings,
        crate::server_connector::set_server_settings,
        crate::server_connector::server_identity_status,
        crate::server_connector::sign_in_to_server,
        crate::server_connector::sign_out_of_server,
        crate::jobs::commands::recording_jobs_snapshot,
        crate::jobs::commands::recording_jobs_pick_imports,
        crate::jobs::commands::recording_job_cancel,
        crate::jobs::commands::recording_job_dismiss,
        crate::jobs::commands::recording_job_retry,
        crate::jobs::commands::language_confirmation::recording_job_confirm_language,
        #[cfg(feature = "wdio")]
        crate::jobs::commands::wdio_recording_job_remote_lifecycle,
        setup::fallback_model_status,
        setup::fallback_model_install,
        setup::fallback_model_cancel_install,
        setup::fallback_model_verify,
        setup::fallback_model_remove,
        setup::fallback_model_set_enabled,
        setup::fallback_model_open_folder,
        setup::silero_vad_status,
        setup::silero_vad_install,
        setup::silero_vad_import_file,
        setup::silero_vad_cancel_install,
        setup::silero_vad_verify,
        setup::silero_vad_remove,
        setup::acoustic_language_detector_status,
        setup::acoustic_language_detector_import,
        setup::acoustic_language_detector_cancel_import,
        setup::acoustic_language_detector_verify,
        setup::acoustic_language_detector_remove,
        setup::list_local_compute_targets,
        setup::set_local_compute_target,
        live::live_status,
        live::live_overlay_status,
        live::show_live_overlay,
        live::hide_live_overlay,
        live::set_live_overlay_surface,
        live::set_live_overlay_enabled,
        crate::live::hotkey_commands::record_live_hotkey,
        crate::live::hotkey_commands::clear_live_hotkey,
        crate::live::hotkey_commands::reset_live_hotkey,
        crate::live::hotkey_commands::record_live_paste_hotkey,
        crate::live::hotkey_commands::clear_live_paste_hotkey,
        crate::live::hotkey_commands::reset_live_paste_hotkey,
        live::set_live_capture_mode,
        live::list_input_devices,
        live::set_input_device,
        live::preflight_input_device,
        live::start_live_session,
        live::start_live_overlay_session,
        live::stop_live_session,
        live::stop_live_overlay_session,
        live::recover_live_session,
        live::delete_recoverable_live_session,
        live::delete_saved_live_session,
        live::show_main_workspace,
        crate::file_actions::restore_recording_playback_path,
        crate::file_actions::release_recording_playback,
        crate::file_actions::transcripts::resolve_owned_live_transcript_paths,
        crate::file_actions::transcripts::read_text_file,
        crate::file_actions::transcripts::read_text_preview,
        crate::file_actions::export::export_transcript,
        crate::file_actions::export::speaker_transcript::export_speaker_transcript,
        crate::file_actions::export::accepted_revision_json::export_accepted_revision_json,
        crate::file_actions::export::accepted_correction::export_accepted_transcript_correction,
        crate::file_actions::export::recovered_recording::export_recovered_recording,
        crate::file_actions::export::saved_recording::export_saved_recording,
        crate::transcript_correction::start_transcript_correction,
        crate::terminology::terminology,
        crate::knowledge_connections::knowledge_connections,
        crate::knowledge_rebuild::knowledge_rebuild,
        crate::knowledge_connections::review_export::export_connection_review_package,
        crate::knowledge_connections::cancel_knowledge_connections,
        crate::transcript_correction::transcript_correction_status,
        crate::transcript_correction::cancel_transcript_correction,
        crate::transcript_correction::publish_transcript_correction,
        crate::transcript_correction::read_accepted_transcript_correction,
        crate::transcript_correction::timing::read_accepted_word_timings,
        crate::transcript_correction::revision::restore::check_damaged_revision_backup,
        crate::transcript_correction::revision::restore::restore_missing_transcript_correction,
        crate::librarian_query::start_librarian_query,
        crate::librarian_query::librarian_query_status,
        crate::librarian_query::cancel_librarian_query,
        crate::student_question::start_student_question,
        crate::student_question::student_question_status,
        crate::student_question::cancel_student_question,
        crate::curator_proposal::start_curator_proposal,
        crate::curator_proposal::start_connection_proposal,
        crate::curator_proposal::curator_proposal_status,
        crate::curator_proposal::cancel_curator_proposal,
        crate::analyst_answer::start_analyst_answer,
        crate::analyst_answer::analyst_answer_status,
        crate::analyst_answer::cancel_analyst_answer,
        crate::coordinator_bundle::start_coordinator_bundle,
        crate::coordinator_bundle::coordinator_bundle_status,
        crate::coordinator_bundle::cancel_coordinator_bundle,
        crate::auditor_report::start_auditor_report,
        crate::auditor_report::auditor_report_status,
        crate::auditor_report::cancel_auditor_report,
        crate::archivist_ingestion::start_archivist_ingestion,
        crate::archivist_ingestion::archivist_ingestion_status,
        crate::archivist_ingestion::cancel_archivist_ingestion,
        crate::file_actions::open_app_path,
        crate::file_actions::reveal_app_path,
        #[cfg(feature = "wdio")]
        crate::tray::wdio_dispatch_tray_action,
        #[cfg(feature = "wdio")]
        build_identity::wdio_process_id,
        #[cfg(feature = "wdio")]
        build_identity::wdio_build_git_sha
    ])
}
