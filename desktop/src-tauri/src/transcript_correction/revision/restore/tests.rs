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
fn legacy_history_refuses_unanchored_tip_and_a_backup_bound_to_an_invalid_source() {
    let root = test_directory("restore-refusals");
    let source = source(&root);
    let one = accept(&source, "first", "25 mg");
    let two = accept(&source, "second", "Dose: 25 mg.");
    let three = accept(&source, "third", "Dose — 25 mg");
    // This profile predates recovery receipts. A later revision is its only evidence.
    for published in [&one, &two, &three] {
        fs::remove_file(receipt::path_for(Path::new(&published.revision_path))).unwrap();
    }
    fs::remove_file(&three.revision_path).unwrap();
    assert!(inspect(&source, 3).is_err());
    let three = accept(&source, "new-third", "Dose — 25 mg");
    fs::remove_file(receipt::path_for(Path::new(&three.revision_path))).unwrap();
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
        Err(HistoryError::Missing(MissingRevision {
            missing_revision: 2,
            missing_count: 2
        }))
    ));
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn restores_adjacent_and_separate_gaps_from_the_tip_across_restarts() {
    let root = test_directory("restore-several");
    let source = source(&root);
    let paths: Vec<_> = (1..=5)
        .map(|n| {
            PathBuf::from(
                accept(
                    &source,
                    &format!("request-{n}"),
                    &format!("Accepted text {n}."),
                )
                .revision_path,
            )
        })
        .collect();
    let original: Vec<_> = paths.iter().map(|p| fs::read(p).unwrap()).collect();
    let backups = root.join("backups");
    fs::create_dir(&backups).unwrap();
    for n in [1, 2, 4] {
        fs::rename(&paths[n - 1], backups.join(n.to_string())).unwrap();
    }
    for (number, count) in [(4, 3), (2, 2), (1, 1)] {
        assert!(
            matches!(load_revision_chain(&source, &root), Err(HistoryError::Missing(gap))
            if (gap.missing_revision, gap.missing_count) == (number, count))
        );
        let plan = inspect(&source, number).unwrap();
        let backup = backups.join(number.to_string());
        assert!(restore_from_backup(
            &source,
            &plan,
            &backups.join(if number == 1 { "2" } else { "1" }),
            |_| Ok(source.clone())
        )
        .is_err());
        assert!(!paths[number as usize - 1].exists());
        restore_from_backup(&source, &plan, &backup, |_| Ok(source.clone())).unwrap();
        assert_eq!(fs::read(&backup).unwrap(), original[number as usize - 1]);
        assert!(inspect(&source, number).is_err());
    }
    assert_eq!(load_revision_chain(&source, &root).unwrap().len(), 5);
    for (path, bytes) in paths.iter().zip(original) {
        assert_eq!(fs::read(path).unwrap(), bytes);
    }
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn refuses_even_a_pinned_backup_if_its_missing_predecessor_has_no_digest() {
    let root = test_directory("restore-unlinked-backup");
    let source = source(&root);
    let first = accept(&source, "first", "First correction.");
    let second = accept(&source, "second", "Second correction.");
    let third = accept(&source, "third", "Third correction.");
    for published in [&first, &second, &third] {
        fs::remove_file(receipt::path_for(Path::new(&published.revision_path))).unwrap();
    }
    let mut backup: TranscriptCorrectionRevision =
        serde_json::from_slice(&fs::read(&second.revision_path).unwrap()).unwrap();
    backup.previous_correction_sha256 = None;
    let bytes = serde_json::to_vec(&backup).unwrap();
    let backup_path = root.join("backup.json");
    fs::write(&backup_path, &bytes).unwrap();
    let mut tip: TranscriptCorrectionRevision =
        serde_json::from_slice(&fs::read(&third.revision_path).unwrap()).unwrap();
    tip.previous_correction_sha256 = Some(correction_sha256(&bytes));
    let tip_bytes = serde_json::to_vec(&tip).unwrap();
    fs::write(&third.revision_path, &tip_bytes).unwrap();
    fs::remove_file(&first.revision_path).unwrap();
    fs::remove_file(&second.revision_path).unwrap();
    let plan = inspect(&source, 2).unwrap();
    assert!(
        restore_from_backup(&source, &plan, &backup_path, |_| Ok(source.clone()))
            .unwrap_err()
            .contains("no valid previous revision digest")
    );
    assert!(!Path::new(&second.revision_path).exists());
    assert_eq!(fs::read(third.revision_path).unwrap(), tip_bytes);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn new_acceptances_preserve_the_tip_even_when_all_revisions_are_missing() {
    let root = test_directory("restore-receipted-tip");
    let source = source(&root);
    let one = accept(&source, "one", "First correction");
    let two = accept(&source, "two", "Second correction");
    let first_backup = root.join("first.json");
    let second_backup = root.join("second.json");
    fs::rename(&one.revision_path, &first_backup).unwrap();
    fs::rename(&two.revision_path, &second_backup).unwrap();
    assert!(
        matches!(load_revision_chain(&source, &root), Err(HistoryError::Missing(g))
        if (g.missing_revision, g.missing_count) == (2, 2))
    );
    let blocked = publish_transcript_correction_revision_with_reader(
        &source,
        "other",
        &"c".repeat(64),
        "Replacement",
        |_| Ok(source.clone()),
    );
    assert!(blocked.unwrap_err().contains("revision 2 is missing"));
    let plan = inspect(&source, 2).unwrap();
    let restore =
        |backup: &Path| restore_from_backup(&source, &plan, backup, |_| Ok(source.clone()));
    assert!(restore(&first_backup).unwrap_err().contains("exact bytes"));
    let receipt_path = receipt::path_for(Path::new(&two.revision_path));
    let original_receipt = fs::read(&receipt_path).unwrap();
    fs::write(&receipt_path, b"{}").unwrap();
    assert!(restore(&second_backup).is_err());
    assert!(!Path::new(&two.revision_path).exists());
    fs::write(&receipt_path, &original_receipt).unwrap();
    restore(&second_backup).unwrap();
    let plan = inspect(&source, 1).unwrap();
    restore_from_backup(&source, &plan, &first_backup, |_| Ok(source.clone())).unwrap();
    assert_eq!(load_revision_chain(&source, &root).unwrap().len(), 2);
    assert_eq!(
        fs::read(two.revision_path).unwrap(),
        fs::read(second_backup).unwrap()
    );
    assert_eq!(
        fs::read(one.revision_path).unwrap(),
        fs::read(first_backup).unwrap()
    );
    fs::remove_dir_all(root).unwrap();
}
