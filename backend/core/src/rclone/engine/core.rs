use crate::utils::types::state::{EnginePhase, EnginePhaseWatch, RcApiEngine};

pub const DEFAULT_API_PORT: u16 = 51900;

impl Default for RcApiEngine {
    fn default() -> Self {
        Self {
            phase: EnginePhase::default(),
            published: tokio::sync::watch::Sender::new(EnginePhase::default()),
            process: None,
            #[cfg(not(feature = "librclone"))]
            process_backend: None,
            #[cfg(not(feature = "librclone"))]
            local_restart_pending: false,
        }
    }
}

impl RcApiEngine {
    /// Follows the phase from outside the engine's lock.
    #[must_use]
    pub fn phase_watch(&self) -> EnginePhaseWatch {
        EnginePhaseWatch(self.published.subscribe())
    }

    fn set_phase(&mut self, phase: EnginePhase) {
        self.published.send_replace(phase.clone());
        self.phase = phase;
    }

    /// Mark the engine as currently running and operational.
    pub fn mark_running(&mut self) {
        self.set_phase(EnginePhase::Running);
    }

    /// Mark the engine as stopped (no process running).
    pub fn mark_stopped(&mut self) {
        self.set_phase(EnginePhase::Stopped);
    }

    /// Mark the engine as shutting down.
    pub fn mark_stopping(&mut self) {
        self.set_phase(EnginePhase::Stopping);
    }

    /// Mark the engine as starting.
    pub fn mark_starting(&mut self) {
        self.set_phase(EnginePhase::Starting);
    }

    /// Mark the engine as having a password-related failure
    /// (rclone config file encryption password missing/wrong).
    pub fn mark_password_failed(&mut self) {
        self.set_phase(EnginePhase::FailedPassword);
    }

    /// Mark the engine as having an RC API HTTP-auth failure
    /// (`--rc-user` / `--rc-pass` rejected by rcd with 401/403).
    pub fn mark_auth_failed(&mut self, message: String) {
        self.set_phase(EnginePhase::FailedAuth { message });
    }

    /// Mark the engine as having a binary-path failure (desktop only).
    #[cfg(not(feature = "librclone"))]
    pub fn mark_path_failed(&mut self) {
        self.set_phase(EnginePhase::FailedPath);
    }

    /// Mark the engine as having a version-too-old failure (desktop only).
    #[cfg(not(feature = "librclone"))]
    pub fn mark_version_failed(&mut self, version: String, required: String) {
        self.set_phase(EnginePhase::FailedVersion { version, required });
    }

    /// Mark the engine as having a port-in-use failure (desktop only).
    #[cfg(not(feature = "librclone"))]
    pub fn mark_port_failed(&mut self, port: u16, message: String) {
        self.set_phase(EnginePhase::FailedPort { port, message });
    }

    /// Mark the engine as having an unspecified failure.
    pub fn mark_other_failed(&mut self, message: String) {
        self.set_phase(EnginePhase::FailedOther { message });
    }

    #[must_use]
    pub fn is_running(&self) -> bool {
        self.phase.is_operational()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_phase_transitions() {
        let mut engine = RcApiEngine::default();
        assert!(matches!(engine.phase, EnginePhase::Stopped));
        assert!(!engine.is_running());

        engine.mark_starting();
        assert!(matches!(engine.phase, EnginePhase::Starting));
        assert!(!engine.is_running()); // Starting is not yet operational

        engine.mark_running();
        assert!(matches!(engine.phase, EnginePhase::Running));
        assert!(engine.is_running());

        engine.mark_stopping();
        assert!(matches!(engine.phase, EnginePhase::Stopping));
        assert!(!engine.is_running());

        engine.mark_stopped();
        assert!(matches!(engine.phase, EnginePhase::Stopped));
        assert!(!engine.is_running());
    }

    #[test]
    fn test_engine_phase_flags() {
        // Test is_failed
        assert!(EnginePhase::FailedPassword.is_failed());
        assert!(
            EnginePhase::FailedAuth {
                message: "auth failed".into()
            }
            .is_failed()
        );
        assert!(
            EnginePhase::FailedOther {
                message: "other failed".into()
            }
            .is_failed()
        );
        assert!(!EnginePhase::Stopped.is_failed());
        assert!(!EnginePhase::Running.is_failed());

        // Test is_auth_failure
        assert!(EnginePhase::FailedPassword.is_auth_failure());
        assert!(
            EnginePhase::FailedAuth {
                message: "auth failed".into()
            }
            .is_auth_failure()
        );
        assert!(
            !EnginePhase::FailedOther {
                message: "other failed".into()
            }
            .is_auth_failure()
        );
        assert!(!EnginePhase::Stopped.is_auth_failure());
    }
}
