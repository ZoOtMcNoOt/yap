use super::super::tests::{accept, source, test_directory};
use super::*;

#[test]
fn restores_exact_middle_revision_and_preserves_all_other_bytes() {
    let root = test_directory("restore-middle");
    let source = source(&root);
    let one = accept(&source, "first", "25 mg");
    let two = accept(&source, "second", "Dose: 25 mg.");
    let three = accept(&source, "third", "Dose — 25 mg");
    let paths = [&one, &two, &three].map(|r| PathBuf::from(&r.revision_path));
    let original = paths.each_ref().map(|p| fs::read(p).unwrap());
    let backup = root.join("backup.json");
    fs::rename(&paths[1], &backup).unwrap();
    let plan = inspect(&source, 2).unwrap();
    let restore = |path: &Path| restore_from_backup(&source, &plan, path, |_| Ok(source.clone()));
    let other = root.join("other.json");
    fs::write(&other, [&original[1][..], b"\n"].concat()).unwrap();
    assert!(restore(&other).unwrap_err().contains("exact bytes"));
    assert!(!paths[1].exists());
    assert_eq!(fs::read(&paths[0]).unwrap(), original[0]);
    assert_eq!(fs::read(&paths[2]).unwrap(), original[2]);
    assert!(restore(&backup).is_ok());
    assert_eq!(paths.each_ref().map(|p| fs::read(p).unwrap()), original);
    assert_eq!(fs::read(&backup).unwrap(), original[1]);
    assert!(restore(&backup).is_err());
    assert_eq!(load_revision_chain(&source, &root).unwrap().len(), 3);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn restore_rechecks_source_successor_and_destination_after_picker() {
    let root = test_directory("restore-race");
    let source = source(&root);
    let one = accept(&source, "first", "25 mg");
    let two = accept(&source, "second", "Dose: 25 mg.");
    let backup = root.join("backup.json");
    fs::rename(&one.revision_path, &backup).unwrap();
    let plan = inspect(&source, 1).unwrap();
    let stale = TrustedTranscriptCorrectionSource {
        source_revision_sha256: "d".repeat(64),
        ..source.clone()
    };
    assert!(restore_from_backup(&source, &plan, &backup, |_| Ok(stale.clone())).is_err());
    let original = fs::read(&two.revision_path).unwrap();
    let changed = [&original[..], b" "].concat();
    fs::write(&two.revision_path, &changed).unwrap();
    let restore = || restore_from_backup(&source, &plan, &backup, |_| Ok(source.clone()));
    assert_eq!(restore().unwrap_err(), HISTORY_CHANGED);
    assert_eq!(fs::read(&two.revision_path).unwrap(), changed);
    assert!(!Path::new(&one.revision_path).exists());
    fs::write(&two.revision_path, &original).unwrap();
    fs::write(&one.revision_path, b"existing file").unwrap();
    assert!(restore().is_err());
    assert_eq!(fs::read(&one.revision_path).unwrap(), b"existing file");
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn refuses_multiple_gaps_missing_tip_and_digest_bound_to_an_invalid_source() {
    let root = test_directory("restore-refusals");
    let source = source(&root);
    let one = accept(&source, "first", "25 mg");
    let two = accept(&source, "second", "Dose: 25 mg.");
    let three = accept(&source, "third", "Dose — 25 mg");
    fs::remove_file(&three.revision_path).unwrap();
    assert!(inspect(&source, 3).is_err());
    let three = accept(&source, "new-third", "Dose — 25 mg");
    let backup = root.join("backup.json");
    fs::rename(&one.revision_path, &backup).unwrap();
    let mut wrong: TranscriptCorrectionRevision =
        serde_json::from_slice(&fs::read(&backup).unwrap()).unwrap();
    wrong.source_revision_sha256 = "f".repeat(64);
    let wrong = serde_json::to_vec(&wrong).unwrap();
    fs::write(&backup, &wrong).unwrap();
    let mut successor: TranscriptCorrectionRevision =
        serde_json::from_slice(&fs::read(&two.revision_path).unwrap()).unwrap();
    successor.previous_correction_sha256 = Some(correction_sha256(&wrong));
    fs::write(&two.revision_path, serde_json::to_vec(&successor).unwrap()).unwrap();
    // A change to revision two also invalidates its retained successor.
    assert!(inspect(&source, 1).is_err());
    let third_bytes = fs::read(&three.revision_path).unwrap();
    fs::remove_file(&three.revision_path).unwrap();
    let plan = inspect(&source, 1).unwrap();
    assert!(
        restore_from_backup(&source, &plan, &backup, |_| Ok(source.clone()))
            .unwrap_err()
            .contains("conflicts with its source")
    );
    assert!(!Path::new(&one.revision_path).exists());
    fs::write(&three.revision_path, third_bytes).unwrap();
    fs::remove_file(&two.revision_path).unwrap();
    assert!(inspect(&source, 1).is_err());
    assert!(matches!(
        load_revision_chain(&source, &root),
        Err(HistoryError::Message(_))
    ));
    fs::remove_dir_all(root).unwrap();
}
