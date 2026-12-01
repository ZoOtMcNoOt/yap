use serde::{Deserialize, Serialize};

use super::{canonical_json_sha256, valid_sha256};

const MAXIMUM_CITATION_TEXT_CHARACTERS: usize = 2_000;
const MAXIMUM_CONCEPT_CHARACTERS: usize = 512;
const MAXIMUM_SOURCE_REVISION_CHARACTERS: usize = 512;

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct SourceCitation {
    pub(crate) concept_id: String,
    pub(crate) source_revision: String,
    pub(crate) content_sha256: String,
    pub(crate) char_start: u64,
    pub(crate) char_end: u64,
    pub(crate) text: String,
}

impl SourceCitation {
    pub(super) fn is_valid(&self) -> bool {
        !self.concept_id.is_empty()
            && self.concept_id.trim() == self.concept_id
            && self.concept_id.chars().count() <= MAXIMUM_CONCEPT_CHARACTERS
            && !self.source_revision.is_empty()
            && self.source_revision.trim() == self.source_revision
            && self.source_revision.chars().count() <= MAXIMUM_SOURCE_REVISION_CHARACTERS
            && valid_sha256(&self.content_sha256)
            && self.char_end > self.char_start
            && self.char_end <= i64::MAX as u64
            && self.char_end - self.char_start == self.text.chars().count() as u64
            && !self.text.is_empty()
            && self.text.chars().count() <= MAXIMUM_CITATION_TEXT_CHARACTERS
    }

    pub(super) fn identity(&self) -> (&str, &str, &str, u64, u64) {
        (
            self.concept_id.as_str(),
            self.source_revision.as_str(),
            self.content_sha256.as_str(),
            self.char_start,
            self.char_end,
        )
    }
}

pub(super) fn citation_sha256(citations: &[SourceCitation]) -> Option<String> {
    canonical_json_sha256(serde_json::to_value(citations).ok()?)
}
