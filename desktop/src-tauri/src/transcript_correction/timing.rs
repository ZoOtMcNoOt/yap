//! Only project stored source intervals when the accepted words have a unique
//! order-preserving match. Generated text never supplies timing evidence.
use std::{
    path::{Path, PathBuf},
    sync::{Arc, LazyLock},
};

use serde::Serialize;

use crate::server_connector::batch::AlignedWord;

// Timing inspection must not exhaust the reader used to open another transcript.
static TIMING_READ: LazyLock<Arc<tokio::sync::Semaphore>> =
    LazyLock::new(|| Arc::new(tokio::sync::Semaphore::new(1)));

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct TimedWord {
    text: String,
    source_word_index: u64,
    start_ms: u64,
    end_ms: u64,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
enum WordTiming {
    NoSourceWords,
    NoUniqueMatch,
    Matched { words: Vec<TimedWord> },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AcceptedTiming {
    output_path: String,
    revision: u64,
    corrected_sha256: String,
    source_revision_sha256: String,
    accepted_revision_sha256: String,
    timing: WordTiming,
}

#[tauri::command]
pub(crate) async fn read_accepted_word_timings(
    window: tauri::WebviewWindow,
    output_path: String,
    revision: u64,
    source_revision_sha256: String,
    corrected_sha256: String,
    accepted_revision_sha256: String,
) -> Result<AcceptedTiming, String> {
    crate::authorization::ensure_main(&window)?;
    super::run_recovery_read(
        PathBuf::from(&output_path),
        TIMING_READ.clone(),
        super::SOURCE_READ_TIMEOUT,
        move |path| {
            Ok(load_accepted_timing(
                &path,
                revision,
                &source_revision_sha256,
                &corrected_sha256,
                &accepted_revision_sha256,
            )?)
        },
    )
    .await
    .map_err(String::from)
}

pub(crate) fn load_accepted_timing(
    path: &Path,
    revision: u64,
    source_revision_sha256: &str,
    corrected_sha256: &str,
    displayed_sha256: &str,
) -> Result<AcceptedTiming, String> {
    let words = if crate::live::recordings::is_primary_live_transcript_path(path) {
        Vec::new()
    } else {
        crate::jobs::read_published_word_timings(path, source_revision_sha256)?
    };
    let accepted = super::revision::read_accepted_transcript_correction(path, Some(revision))?;
    let current = accepted
        .accepted_revision
        .filter(|entry| {
            entry.revision == revision
                && entry.corrected_sha256 == corrected_sha256
                && entry.source_revision_sha256 == source_revision_sha256
        })
        .ok_or("The saved correction changed. Refresh saved corrections.")?;
    let accepted_revision_sha256 = accepted
        .accepted_revision_sha256
        .ok_or("The accepted revision digest is unavailable.")?;
    if accepted_revision_sha256 != displayed_sha256 {
        return Err("The accepted revision file changed. Refresh saved corrections before reading its word timings.".into());
    }
    Ok(AcceptedTiming {
        accepted_revision_sha256,
        output_path: accepted.output_path,
        revision,
        corrected_sha256: current.corrected_sha256,
        source_revision_sha256: current.source_revision_sha256,
        timing: match_words(&words, &current.corrected_text),
    })
}

impl AcceptedTiming {
    pub(crate) fn export_json(&self) -> Result<String, String> {
        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        struct Document<'a> {
            schema_version: u8,
            revision: u64,
            source_revision_sha256: &'a str,
            accepted_revision_sha256: &'a str,
            corrected_sha256: &'a str,
            words: &'a [TimedWord],
        }
        let WordTiming::Matched { words } = &self.timing else {
            return Err(
                "This revision has no uniquely matched source word timings to export.".into(),
            );
        };
        // Source validation bounds the projection to 16,384 words and
        // accepted text to 32,768 characters. Keep the document compact.
        let mut json = serde_json::to_string(&Document {
            schema_version: 1,
            revision: self.revision,
            source_revision_sha256: &self.source_revision_sha256,
            accepted_revision_sha256: &self.accepted_revision_sha256,
            corrected_sha256: &self.corrected_sha256,
            words,
        })
        .map_err(|_| "Could not encode the saved word timings.")?;
        json.push('\n');
        Ok(json)
    }
}

// A single terminal sentence mark and capitalization of the first corrected
// word are display edits. Internal punctuation, digits and accents are exact.
fn word_stem(word: &str) -> &str {
    word.strip_suffix(['.', '?', '!'])
        .filter(|stem| stem.ends_with(char::is_alphanumeric))
        .unwrap_or(word)
}

fn same_word(source: &str, corrected: &str, first: bool) -> bool {
    let source = word_stem(source);
    let corrected = word_stem(corrected);
    if source == corrected {
        return true;
    }
    if !first {
        return false;
    }
    let mut source_chars = source.chars();
    let mut corrected_chars = corrected.chars();
    let (Some(lower), Some(upper)) = (source_chars.next(), corrected_chars.next()) else {
        return false;
    };
    // Require a reversible single-character change so expansions and
    // locale-dependent spellings cannot acquire another word's interval.
    source_chars.as_str() == corrected_chars.as_str()
        && lower.is_lowercase()
        && lower.to_uppercase().eq(std::iter::once(upper))
        && upper.to_lowercase().eq(std::iter::once(lower))
}

fn matches_word(corrected: &str, first: bool) -> impl Fn(&&AlignedWord) -> bool + '_ {
    let nfc = icu_normalizer::ComposingNormalizerBorrowed::new_nfc();
    let corrected = nfc.normalize(corrected);
    move |word| same_word(&nfc.normalize(&word.text), &corrected, first)
}

fn match_words(source: &[AlignedWord], corrected: &str) -> WordTiming {
    if source.is_empty() {
        return WordTiming::NoSourceWords;
    }
    let tokens: Vec<_> = corrected.split_whitespace().collect();
    if tokens.is_empty() || tokens.len() > source.len() {
        return WordTiming::NoUniqueMatch;
    }
    // Earliest and latest subsequences bracket every possible mapping. If
    // their indices agree at every position, the mapping is unique.
    let mut forward = source.iter();
    let mut words = Vec::with_capacity(tokens.len());
    for (i, token) in tokens.iter().enumerate() {
        let Some(word) = forward.find(matches_word(token, i == 0)) else {
            return WordTiming::NoUniqueMatch;
        };
        words.push(TimedWord {
            text: (*token).into(),
            source_word_index: word.word_index,
            start_ms: word.start_ms,
            end_ms: word.end_ms,
        });
    }
    let mut backward = source.iter().rev();
    for (i, entry) in words.iter().enumerate().rev() {
        let latest = backward.find(matches_word(&entry.text, i == 0));
        if latest.map(|w| w.word_index) != Some(entry.source_word_index) {
            return WordTiming::NoUniqueMatch;
        }
    }
    WordTiming::Matched { words }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::server_connector::batch::AlignedWordAttribution;

    fn source(text: &str) -> Vec<AlignedWord> {
        text.split_whitespace()
            .enumerate()
            .map(|(index, word)| AlignedWord {
                word_index: index as u64,
                text: word.into(),
                start_ms: index as u64 * 127,
                end_ms: index as u64 * 127 + 93,
                turn_id: None,
                attribution: AlignedWordAttribution::Unknown,
                confidence: None,
            })
            .collect()
    }

    #[test]
    fn timing_document_contains_only_selected_identity_and_all_matched_words() {
        let mut view = AcceptedTiming {
            output_path: "/private/original.txt".into(),
            accepted_revision_sha256: "c".repeat(64),
            revision: 3,
            source_revision_sha256: "a".repeat(64),
            corrected_sha256: "b".repeat(64),
            timing: match_words(&source("skip café 東京."), "café 東京!"),
        };
        let json = view.export_json().unwrap();
        assert!(json.ends_with('\n'));
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&json).unwrap(),
            serde_json::json!({
                "schemaVersion": 1, "revision": 3, "acceptedRevisionSha256":"c".repeat(64), "sourceRevisionSha256": "a".repeat(64), "correctedSha256": "b".repeat(64),
                "words": [{"text":"café","sourceWordIndex":1,"startMs":127,"endMs":220},
                          {"text":"東京!","sourceWordIndex":2,"startMs":254,"endMs":347}]
            })
        );
        for unavailable in [WordTiming::NoUniqueMatch, WordTiming::NoSourceWords] {
            view.timing = unavailable;
            assert!(view.export_json().is_err());
        }
    }

    #[test]
    fn deletion_and_sentence_edits_keep_exact_source_indices_and_intervals() {
        let WordTiming::Matched { words } =
            match_words(&source("Um, the café opens."), "The  café\nopens!")
        else {
            panic!("expected timed words")
        };
        assert_eq!(
            words
                .iter()
                .map(|w| (w.text.as_str(), w.source_word_index, w.start_ms, w.end_ms))
                .collect::<Vec<_>>(),
            [
                ("The", 1, 127, 220),
                ("café", 2, 254, 347),
                ("opens!", 3, 381, 474)
            ]
        );
    }

    #[test]
    fn initial_capitalization_preserves_unique_source_intervals_across_scripts() {
        for (original, accepted) in [
            ("une école ouverte.", "École ouverte!"),
            ("вижу ёлку здесь.", "Ёлку здесь!"),
            ("μία άνοιξη εδώ.", "Άνοιξη εδώ!"),
        ] {
            let WordTiming::Matched { words } = match_words(&source(original), accepted) else {
                panic!("missing source timings for {accepted}")
            };
            assert_eq!(words.len(), 2);
            assert_eq!(words[0].text, accepted.split_whitespace().next().unwrap());
            assert_eq!(
                (
                    words[0].source_word_index,
                    words[0].start_ms,
                    words[0].end_ms
                ),
                (1, 127, 220)
            );
            assert_eq!(words[1].source_word_index, 2);
        }
    }

    #[test]
    fn capitalization_refuses_ambiguous_or_non_reversible_word_matches() {
        for (original, accepted) in [
            ("école École ouverte", "École ouverte"),
            ("ßeta", "SSeta"),
            ("ſet", "Set"),
            ("ıstanbul", "Istanbul"),
            ("école", "Ecole"),
            ("école", "ÉCOLE"),
            ("déjà école", "Déjà École"),
        ] {
            assert_eq!(
                match_words(&source(original), accepted),
                WordTiming::NoUniqueMatch,
                "{accepted}"
            );
        }
    }

    #[test]
    fn repeated_words_require_one_ordered_mapping() {
        assert_eq!(
            match_words(&source("we go go now."), "We go now!"),
            WordTiming::NoUniqueMatch
        );
        assert!(matches!(
            match_words(&source("we go go now."), "We go go now!"),
            WordTiming::Matched { .. }
        ));
    }

    #[test]
    fn canonical_equivalence_preserves_accepted_text_and_refuses_ambiguous_intervals() {
        assert_eq!(
            match_words(&source("cafe\u{301} café"), "café"),
            WordTiming::NoUniqueMatch
        );
        let WordTiming::Matched { words } =
            match_words(&source("skip école café"), "E\u{301}cole cafe\u{301}!")
        else {
            panic!("expected a unique interval for each accepted word")
        };
        assert_eq!(words[0].text, "E\u{301}cole");
        assert_eq!(words[1].text, "cafe\u{301}!");
        assert_eq!(
            (words[0].source_word_index, words[1].source_word_index),
            (1, 2)
        );
        assert_eq!(
            match_words(&source("ﬁle"), "file"),
            WordTiming::NoUniqueMatch
        );
    }

    #[test]
    fn unsupported_edits_have_no_inferred_intervals() {
        let original = source("doses 2.5 mg café.");
        for text in [
            "Doses about 2.5 mg café.",
            "Doses 25 mg café.",
            "mg 2.5",
            "cafe.",
            "cAFÉ.",
        ] {
            assert_eq!(match_words(&original, text), WordTiming::NoUniqueMatch);
        }
        assert_eq!(match_words(&[], "New text"), WordTiming::NoSourceWords);
    }
}
