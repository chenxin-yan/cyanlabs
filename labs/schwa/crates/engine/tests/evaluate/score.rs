//! Scoring knows the answer. Session playback must not.

#[derive(Debug, PartialEq, Eq)]
pub enum Meaning {
    Preserved,
    Critical,
    Review,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Score {
    pub edits: usize,
    pub reference_words: usize,
    pub meaning: Meaning,
}

impl std::fmt::Display for Score {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        if self.reference_words == 0 {
            write!(f, "{} insertions (no reference words)", self.edits)?;
        } else {
            write!(f, "{}/{} word edits", self.edits, self.reference_words)?;
        }
        write!(f, ", {:?}", self.meaning)
    }
}

pub struct Reference<'a> {
    pub text: &'a str,
    pub equivalent: &'a [&'a str],
    pub critical: &'a [&'a str],
}

impl Reference<'_> {
    pub fn score(&self, candidate: &str) -> Score {
        let reference = words(self.text);
        let actual = words(candidate);
        let matches = |text: &&str| words(text) == actual;
        let meaning =
            if (reference.is_empty() && !actual.is_empty()) || self.critical.iter().any(matches) {
                Meaning::Critical
            } else if actual == reference || self.equivalent.iter().any(matches) {
                Meaning::Preserved
            } else {
                Meaning::Review
            };
        Score {
            edits: distance(&reference, &actual),
            reference_words: reference.len(),
            meaning,
        }
    }
}

// Ignore sentence punctuation, not signs, decimal points or internal apostrophes.
fn words(text: &str) -> Vec<String> {
    text.split_whitespace()
        .map(|word| word.trim_end_matches(['.', ',', '!', '?', ';', ':']))
        .filter(|word| !word.is_empty())
        .map(str::to_ascii_lowercase)
        .collect()
}

// Word-level Levenshtein distance: insert, delete or substitute one word per edit.
fn distance(reference: &[String], actual: &[String]) -> usize {
    let mut previous: Vec<_> = (0..=actual.len()).collect();
    for (i, expected) in reference.iter().enumerate() {
        let mut row = vec![i + 1];
        for (j, word) in actual.iter().enumerate() {
            let replace = previous[j] + usize::from(expected != word);
            let delete = previous[j + 1] + 1;
            let insert = row[j] + 1;
            row.push(replace.min(delete).min(insert));
        }
        previous = row;
    }
    previous[actual.len()]
}
