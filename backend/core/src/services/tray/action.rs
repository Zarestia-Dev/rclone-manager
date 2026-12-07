use crate::utils::types::remotes::OperationType;

/// Represents a specific action for a specific remote/profile in the tray menu.
#[derive(Debug, PartialEq, Clone)]
pub enum TrayAction {
    // Dynamic profile-specific actions (operation_type, remote, profile)
    StartProfile(OperationType, String, String),
    StopProfile(OperationType, String, String),

    // Quick run actions
    StartQuickRun(String),
    StopQuickRun(String),

    // Workflow actions
    StartWorkflow(String),
    StopWorkflow(String),

    // Remote-level actions
    Browse(String, String),
    BrowseInApp(String),

    // Global actions
    UnmountAll,
    StopAllJobs,
    StopAllServes,
    OpenFileBrowser,
    ShowApp,
    Quit,
}

/// IDs join their parts with `__`, so `_` (and `%`) inside a part are percent-encoded.
fn encode_part(part: &str) -> String {
    urlencoding::encode(part).replace('_', "%5F")
}

fn decode_part(part: &str) -> String {
    urlencoding::decode(part).map_or_else(|_| part.to_string(), std::borrow::Cow::into_owned)
}

impl TrayAction {
    /// Actions that do not expose configuration or control operations while locked.
    pub fn allowed_when_locked(&self) -> bool {
        matches!(self, Self::ShowApp | Self::Quit)
    }

    /// The menu entry's ID: a verb, then its encoded arguments, joined by `__`.
    /// Example: `StartProfile(Mount, "myRemote", "profile1")` is `start__mount__myRemote__profile1`.
    pub fn to_id(&self) -> String {
        let (verb, args): (&str, Vec<&str>) = match self {
            Self::StartProfile(op, remote, profile) => {
                ("start", vec![op.as_str(), remote, profile])
            }
            Self::StopProfile(op, remote, profile) => ("stop", vec![op.as_str(), remote, profile]),
            Self::StartQuickRun(id) => ("start_quick_run", vec![id]),
            Self::StopQuickRun(id) => ("stop_quick_run", vec![id]),
            Self::StartWorkflow(id) => ("start_workflow", vec![id]),
            Self::StopWorkflow(id) => ("stop_workflow", vec![id]),
            Self::Browse(remote, profile) => ("browse", vec![remote, profile]),
            Self::BrowseInApp(remote) => ("browse_in_app", vec![remote]),
            Self::UnmountAll => ("unmount_all", vec![]),
            Self::StopAllJobs => ("stop_all_jobs", vec![]),
            Self::StopAllServes => ("stop_all_serves", vec![]),
            Self::OpenFileBrowser => ("open_file_browser", vec![]),
            Self::ShowApp => ("show_app", vec![]),
            Self::Quit => ("quit", vec![]),
        };
        std::iter::once(verb.to_string())
            .chain(args.into_iter().map(encode_part))
            .collect::<Vec<_>>()
            .join("__")
    }

    /// Parses an ID made by [`Self::to_id`]; any other ID is `None`.
    pub fn from_id(id: &str) -> Option<Self> {
        let mut parts = id.split("__");
        let verb = parts.next()?;
        let args: Vec<String> = parts.map(decode_part).collect();
        Some(match (verb, args.as_slice()) {
            ("start", [op, remote, profile]) => {
                Self::StartProfile(op.parse().ok()?, remote.clone(), profile.clone())
            }
            ("stop", [op, remote, profile]) => {
                Self::StopProfile(op.parse().ok()?, remote.clone(), profile.clone())
            }
            ("start_quick_run", [id]) => Self::StartQuickRun(id.clone()),
            ("stop_quick_run", [id]) => Self::StopQuickRun(id.clone()),
            ("start_workflow", [id]) => Self::StartWorkflow(id.clone()),
            ("stop_workflow", [id]) => Self::StopWorkflow(id.clone()),
            ("browse", [remote, profile]) => Self::Browse(remote.clone(), profile.clone()),
            ("browse_in_app", [remote]) => Self::BrowseInApp(remote.clone()),
            ("unmount_all", []) => Self::UnmountAll,
            ("stop_all_jobs", []) => Self::StopAllJobs,
            ("stop_all_serves", []) => Self::StopAllServes,
            ("open_file_browser", []) => Self::OpenFileBrowser,
            ("show_app", []) => Self::ShowApp,
            ("quit", []) => Self::Quit,
            _ => return None,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_tray_action_id_roundtrip() {
        let actions = vec![
            TrayAction::StartProfile(
                OperationType::Mount,
                "myRemote".to_string(),
                "profile1".to_string(),
            ),
            TrayAction::StopProfile(
                OperationType::Mount,
                "myRemote".to_string(),
                "profile1".to_string(),
            ),
            TrayAction::StartProfile(OperationType::Sync, "remote".to_string(), "p".to_string()),
            TrayAction::StartProfile(OperationType::Check, "remote".to_string(), "p".to_string()),
            TrayAction::StopProfile(OperationType::Check, "remote".to_string(), "p".to_string()),
            TrayAction::StartQuickRun("qr-test-123".to_string()),
            TrayAction::StopQuickRun("qr-test-123".to_string()),
            TrayAction::StartWorkflow("wf-test-123".to_string()),
            TrayAction::StopWorkflow("wf-test-123".to_string()),
            TrayAction::Browse("remote".to_string(), "profile1".to_string()),
            TrayAction::BrowseInApp("remote".to_string()),
            TrayAction::UnmountAll,
            TrayAction::StopAllJobs,
            TrayAction::StopAllServes,
            TrayAction::OpenFileBrowser,
            TrayAction::ShowApp,
            TrayAction::Quit,
        ];

        for action in actions {
            let id = action.to_id();
            let parsed =
                TrayAction::from_id(&id).unwrap_or_else(|| panic!("Should parse back: {id}"));
            assert_eq!(action, parsed);
        }
    }

    #[test]
    fn ids_survive_names_that_contain_the_separator() {
        for name in [
            "my__remote",
            "_lead",
            "trail_",
            "a%5Fb",
            "100%",
            "Foto ğraf",
            "x__y__z",
        ] {
            for action in [
                TrayAction::StartProfile(OperationType::Sync, name.into(), name.into()),
                TrayAction::StopProfile(OperationType::Mount, name.into(), name.into()),
                TrayAction::StopProfile(OperationType::Serve, "r".into(), name.into()),
                TrayAction::Browse(name.into(), "p".into()),
                TrayAction::BrowseInApp(name.into()),
                TrayAction::StartQuickRun(name.into()),
                TrayAction::StopWorkflow(name.into()),
            ] {
                let id = action.to_id();
                assert_eq!(TrayAction::from_id(&id), Some(action), "{id}");
            }
        }
    }

    #[test]
    fn unknown_or_malformed_ids_are_ignored() {
        for id in [
            "",
            "status__remote",
            "bogus__a__b",
            "start__sync__only",
            "start__not-an-operation__a__b",
            "quit__extra",
            "a__b__c__d",
        ] {
            assert_eq!(TrayAction::from_id(id), None, "{id}");
        }
    }
}
