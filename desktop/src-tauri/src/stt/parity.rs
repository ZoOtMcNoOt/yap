pub fn word_error_rate(reference: &str, hypothesis: &str) -> f64 {
    let reference: Vec<&str> = reference.split_whitespace().collect();
    let hypothesis: Vec<&str> = hypothesis.split_whitespace().collect();
    if reference.is_empty() {
        return if hypothesis.is_empty() { 0.0 } else { 1.0 };
    }
    edit_distance(&reference, &hypothesis) as f64 / reference.len() as f64
}

fn edit_distance(a: &[&str], b: &[&str]) -> usize {
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    let mut curr = vec![0usize; b.len() + 1];
    for (i, a_word) in a.iter().enumerate() {
        curr[0] = i + 1;
        for (j, b_word) in b.iter().enumerate() {
            let cost = if a_word.eq_ignore_ascii_case(b_word) {
                0
            } else {
                1
            };
            curr[j + 1] = (prev[j + 1] + 1).min(curr[j] + 1).min(prev[j] + cost);
        }
        std::mem::swap(&mut prev, &mut curr);
    }
    prev[b.len()]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wer_zero_for_identical() {
        assert_eq!(
            word_error_rate("the quick brown fox", "the quick brown fox"),
            0.0
        );
    }

    #[test]
    fn wer_counts_one_substitution() {
        assert!(
            (word_error_rate("the quick brown fox", "the quick green fox") - 0.25).abs() < 1e-9
        );
    }

    #[test]
    fn wer_is_case_insensitive() {
        assert_eq!(word_error_rate("Hello World", "hello world"), 0.0);
    }

    #[test]
    fn wer_handles_empty_reference() {
        assert_eq!(word_error_rate("", ""), 0.0);
        assert_eq!(word_error_rate("", "extra"), 1.0);
    }
}
