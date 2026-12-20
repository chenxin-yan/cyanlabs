//! Offline fixtures only. No device, provider, wall clock or user text.

mod score;

use schwa_engine::{Phase, Session, SessionId};
use score::{Meaning, Reference, Score};

#[derive(Debug, PartialEq, Eq)]
enum NoDraft {
    NoSpeech,
    Uncertain,
    InvalidOutput,
    Refused,
    TimedOut,
}

enum Event<'a> {
    Transcript {
        raw: &'a str,
        draft: &'a str,
        uncertain: &'a [&'a str],
    },
    Silence,
    Refusal,
    Deadline,
}

fn speech<'a>(raw: &'a str, draft: &'a str) -> Event<'a> {
    Event::Transcript {
        raw,
        draft,
        uncertain: &[],
    }
}

impl<'a> Event<'a> {
    fn classify(self) -> Result<(&'a str, &'a str), NoDraft> {
        match self {
            Self::Silence => Err(NoDraft::NoSpeech),
            Self::Refusal => Err(NoDraft::Refused),
            Self::Deadline => Err(NoDraft::TimedOut),
            Self::Transcript {
                raw,
                draft,
                uncertain,
            } => {
                if !raw.contains(char::is_alphanumeric) || !draft.contains(char::is_alphanumeric) {
                    Err(NoDraft::InvalidOutput)
                } else if !uncertain.is_empty() {
                    Err(NoDraft::Uncertain)
                } else {
                    Ok((raw, draft))
                }
            }
        }
    }
}

fn processing(session: &mut Session) -> SessionId {
    let id = session.begin().unwrap();
    session.ready(id);
    assert!(session.release(id));
    id
}

fn assert_clean_retry(session: &mut Session, old: SessionId) {
    assert_eq!(session.phase(), &Phase::Idle);
    session.ready(old);
    assert!(!session.release(old));
    session.recognized(old, "late while idle".into());
    assert_eq!(session.phase(), &Phase::Idle);

    let retry = processing(session);
    session.cancel(old);
    session.recognized(old, "late during retry".into());
    assert_eq!(session.phase(), &Phase::Processing);
    session.recognized(retry, "retry".into());
    session.recognized(old, "late during preview".into());
    session.cancel(old);
    assert_eq!(session.phase(), &Phase::Preview("retry".into()));
    session.cancel(retry);
    assert_eq!(session.phase(), &Phase::Idle);
}

// Drive the same public interface as the menu-bar demo. Only the scorer gets the reference.
fn replay(event: Event<'_>) -> Result<(&str, String), NoDraft> {
    let mut session = Session::default();
    let id = processing(&mut session);
    match event.classify() {
        Ok((raw, draft)) => {
            session.recognized(id, draft.into());
            let Phase::Preview(preview) = session.phase() else {
                panic!("missing preview");
            };
            let draft = preview.clone();
            session.cancel(id);
            assert_eq!(session.phase(), &Phase::Idle);
            Ok((raw, draft))
        }
        Err(reason) => {
            session.cancel(id);
            assert_clean_retry(&mut session, id);
            Err(reason)
        }
    }
}

#[test]
fn compare_recognition_and_cleanup() {
    use Meaning::*;
    let reference = Reference {
        text: "Don't send the report until Friday.",
        equivalent: &["Do not send the report until Friday."],
        critical: &[
            "Send the report until Friday.",
            "Don't send the report until Thursday.",
        ],
    };
    let score = |edits, meaning| Score {
        edits,
        reference_words: 6,
        meaning,
    };
    let check = |label: &str, raw: &str, draft: &str, expected: [Score; 2]| {
        let (heard, preview) = replay(speech(raw, draft)).unwrap();
        let before = reference.score(heard);
        let after = reference.score(&preview);
        println!("{label}: raw {before} → draft {after}");
        assert_eq!([before, after], expected, "{label}");
    };
    check(
        "expanded contraction",
        "do not send the report until friday",
        reference.text,
        [score(2, Preserved), score(0, Preserved)],
    );
    check(
        "lost negation",
        reference.text,
        "Send the report until Friday.",
        [score(0, Preserved), score(1, Critical)],
    );
    check(
        "wrong day",
        "don't send the report until thursday",
        "Don't send the report until Thursday.",
        [score(1, Critical), score(1, Critical)],
    );
    check(
        "unlabelled deletion",
        reference.text,
        "Don't send report until Friday.",
        [score(0, Preserved), score(1, Review)],
    );
    check(
        "unlabelled insertion",
        reference.text,
        "Don't send the final report until Friday.",
        [score(0, Preserved), score(1, Review)],
    );
}

#[test]
fn cleanup_can_fix_a_name_but_change_a_number() {
    let reference = Reference {
        text: "Send Maya 1.50",
        equivalent: &[],
        critical: &["Send Mia 1.50", "Send Maya 150"],
    };
    let (raw, draft) = replay(speech("send mia 1.50", "Send Maya 150.")).unwrap();
    for (stage, text) in [("raw", raw), ("draft", draft.as_str())] {
        let score = reference.score(text);
        println!("name and amount: {stage} {score}");
        assert_eq!(
            score,
            Score {
                edits: 1,
                reference_words: 3,
                meaning: Meaning::Critical
            }
        );
    }
}

#[test]
fn invented_speech_has_no_word_rate() {
    let silence = Reference {
        text: "",
        equivalent: &[],
        critical: &[],
    };
    let (raw, preview) = replay(speech("hello there", "Hello there!")).unwrap();
    let score = silence.score(&preview);
    assert_eq!(silence.score(raw), score);
    println!("no-speech control: raw and draft {score}");
    assert_eq!(
        score.to_string(),
        "2 insertions (no reference words), Critical"
    );
}

#[test]
fn withheld_replies_leave_the_session_ready_for_retry() {
    let uncertain = Event::Transcript {
        raw: "meet on thursday",
        draft: "Meet on Friday.",
        uncertain: &["thursday"],
    };
    for (reply, expected) in [
        (uncertain, NoDraft::Uncertain),
        (speech("  ", "Hello!"), NoDraft::InvalidOutput),
        (speech("hello", "..."), NoDraft::InvalidOutput),
        (Event::Silence, NoDraft::NoSpeech),
        (Event::Refusal, NoDraft::Refused),
        (Event::Deadline, NoDraft::TimedOut),
    ] {
        let reason = replay(reply).unwrap_err();
        println!("withheld: {reason:?}");
        assert_eq!(reason, expected);
    }
}

#[test]
fn cancellation_before_or_after_release_discards_late_results() {
    for phase in [Phase::Preparing, Phase::Recording, Phase::Processing] {
        let mut session = Session::default();
        let id = session.begin().unwrap();
        if phase != Phase::Preparing {
            session.ready(id);
        }
        if phase == Phase::Processing {
            assert!(session.release(id));
        }
        assert_eq!(session.phase(), &phase);
        session.cancel(id);
        assert_clean_retry(&mut session, id);
        println!("cancelled during {phase:?}");
    }
}
