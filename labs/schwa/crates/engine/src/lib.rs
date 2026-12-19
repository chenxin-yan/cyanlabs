//! One dictation at a time. The host tags each callback with the ID from `begin`.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SessionId(u64);

#[derive(Default, Debug, PartialEq, Eq)]
pub enum Phase {
    #[default]
    Idle,
    Preparing,
    Recording,
    Processing,
    Preview(String),
}

#[derive(Default)]
pub struct Session {
    generation: u64,
    phase: Phase,
}

impl Session {
    pub fn phase(&self) -> &Phase {
        &self.phase
    }

    /// Ignore repeated presses. Cancel the current session before starting another.
    pub fn begin(&mut self) -> Option<SessionId> {
        if self.phase != Phase::Idle {
            return None;
        }
        self.generation += 1;
        self.phase = Phase::Preparing;
        Some(SessionId(self.generation))
    }

    pub fn ready(&mut self, id: SessionId) {
        if id.0 == self.generation && self.phase == Phase::Preparing {
            self.phase = Phase::Recording;
        }
    }

    /// Returns true only for the release that should start recognition.
    pub fn release(&mut self, id: SessionId) -> bool {
        if id.0 != self.generation {
            return false;
        }
        match self.phase {
            Phase::Preparing => self.phase = Phase::Idle,
            Phase::Recording => {
                self.phase = Phase::Processing;
                return true;
            }
            _ => {}
        }
        false
    }

    pub fn recognized(&mut self, id: SessionId, draft: String) {
        if id.0 == self.generation && self.phase == Phase::Processing {
            self.phase = Phase::Preview(draft);
        }
    }

    /// Cancellation, timeout and dismissal discard any pending draft.
    pub fn cancel(&mut self, id: SessionId) {
        if id.0 == self.generation {
            self.phase = Phase::Idle;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_release_and_one_draft_per_hold() {
        let mut session = Session::default();
        let id = session.begin().unwrap();
        assert_eq!(session.begin(), None);
        session.recognized(id, "too early".into());
        assert_eq!(session.phase(), &Phase::Preparing);
        session.ready(id);
        assert!(session.release(id));
        session.ready(id);
        assert!(!session.release(id));
        session.recognized(id, "first".into());
        session.recognized(id, "duplicate".into());
        assert_eq!(session.phase(), &Phase::Preview("first".into()));
        session.cancel(id);
        assert_eq!(session.phase(), &Phase::Idle);
    }

    #[test]
    fn releasing_before_ready_never_starts_recognition() {
        let mut session = Session::default();
        let id = session.begin().unwrap();
        assert!(!session.release(id));
        session.ready(id);
        assert_eq!(session.phase(), &Phase::Idle);
    }

    #[test]
    fn a_release_after_cancellation_is_ignored() {
        let mut session = Session::default();
        let id = session.begin().unwrap();
        session.ready(id);
        session.cancel(id);
        assert!(!session.release(id));
        assert_eq!(session.phase(), &Phase::Idle);
    }

    #[test]
    fn stale_callbacks_cannot_affect_a_new_session() {
        let mut session = Session::default();
        let old = session.begin().unwrap();
        session.ready(old);
        assert!(session.release(old));
        session.cancel(old);
        session.recognized(old, "cancelled".into());
        assert_eq!(session.phase(), &Phase::Idle);

        let new = session.begin().unwrap();
        session.ready(old);
        assert_eq!(session.phase(), &Phase::Preparing);
        session.ready(new);
        assert!(!session.release(old));
        assert!(session.release(new));
        session.cancel(old);
        session.recognized(old, "late".into());
        assert_eq!(session.phase(), &Phase::Processing);
    }
}
