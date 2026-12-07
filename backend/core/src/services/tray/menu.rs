//! The tray menu as plain data: what it shows and which action each entry runs.
use super::action::TrayAction;
use super::snapshot::{TrayProfileSummary, TrayRemoteSummary, TrayRunSummary, TraySnapshot};
use crate::t;
use crate::utils::types::remotes::OperationType;

#[derive(Debug, PartialEq, Clone)]
pub struct RegularItem {
    pub id: String,
    pub label: String,
    pub enabled: bool,
}

#[derive(Debug, PartialEq, Clone)]
pub struct CheckItem {
    pub id: String,
    pub label: String,
    pub enabled: bool,
    pub checked: bool,
}

#[derive(Debug, PartialEq, Clone)]
pub struct SubmenuPlan {
    pub label: String,
    pub enabled: bool,
    pub items: Vec<MenuItemKind>,
}

#[derive(Debug, PartialEq, Clone)]
pub enum MenuItemKind {
    Regular(RegularItem),
    Check(CheckItem),
    Submenu(SubmenuPlan),
    Separator,
}

#[derive(PartialEq, Clone, Debug)]
pub struct MenuPlan {
    pub items: Vec<MenuItemKind>,
}

impl MenuPlan {
    /// A locked tray exposes no remote names, profiles, or operational controls.
    pub fn locked(web_ui: bool) -> Self {
        Self {
            items: vec![open_item(web_ui), quit_item()],
        }
    }

    /// `web_ui` is set when the interface is the web UI in a browser, not a window.
    pub fn build(snapshot: &TraySnapshot, max_tray_items: usize, web_ui: bool) -> Self {
        let mut items: Vec<MenuItemKind> = Vec::new();

        items.push(open_item(web_ui));

        items.push(MenuItemKind::Regular(RegularItem {
            id: TrayAction::OpenFileBrowser.to_id(),
            label: t!("tray.openFileBrowser"),
            enabled: true,
        }));

        items.push(MenuItemKind::Separator);

        for (runs, count_key, start, stop) in [
            (
                &snapshot.quick_runs,
                "tray.quickRunsCount",
                TrayAction::StartQuickRun as fn(String) -> TrayAction,
                TrayAction::StopQuickRun as fn(String) -> TrayAction,
            ),
            (
                &snapshot.workflows,
                "tray.workflowsCount",
                TrayAction::StartWorkflow,
                TrayAction::StopWorkflow,
            ),
        ] {
            let visible: Vec<&TrayRunSummary> = runs.iter().filter(|r| r.show_on_tray).collect();
            if !visible.is_empty() {
                items.push(MenuItemKind::Submenu(build_runs_submenu(
                    &visible, count_key, start, stop,
                )));
                items.push(MenuItemKind::Separator);
            }
        }

        let visible_remotes: Vec<&TrayRemoteSummary> = snapshot
            .remotes
            .iter()
            .filter(|r| r.show_on_tray)
            .take(max_tray_items)
            .collect();

        if !visible_remotes.is_empty() {
            for remote_summary in &visible_remotes {
                items.push(MenuItemKind::Submenu(build_remote_submenu(
                    remote_summary,
                    snapshot,
                )));
            }
            items.push(MenuItemKind::Separator);
        }

        // Shown whatever the remotes above: work runs on hidden remotes too.
        for (action, label, enabled) in [
            (
                TrayAction::UnmountAll,
                "tray.unmountAll",
                snapshot.mount_count > 0,
            ),
            (
                TrayAction::StopAllJobs,
                "tray.stopAllJobs",
                !snapshot.active_job_remotes.is_empty(),
            ),
            (
                TrayAction::StopAllServes,
                "tray.stopAllServes",
                snapshot.serve_count > 0,
            ),
        ] {
            items.push(MenuItemKind::Regular(RegularItem {
                id: action.to_id(),
                label: t!(label),
                enabled,
            }));
        }
        items.push(MenuItemKind::Separator);
        items.push(quit_item());

        Self { items }
    }
}

fn open_item(web_ui: bool) -> MenuItemKind {
    MenuItemKind::Regular(RegularItem {
        id: TrayAction::ShowApp.to_id(),
        label: if web_ui {
            t!("tray.openWebUI")
        } else {
            t!("tray.showApp")
        },
        enabled: true,
    })
}

fn quit_item() -> MenuItemKind {
    MenuItemKind::Regular(RegularItem {
        id: TrayAction::Quit.to_id(),
        label: t!("tray.quit"),
        enabled: true,
    })
}

// Plan builders (pure data, off main thread)

fn build_remote_submenu(
    remote_summary: &TrayRemoteSummary,
    snapshot: &TraySnapshot,
) -> SubmenuPlan {
    let remote = &remote_summary.name;
    let mut submenu_items: Vec<MenuItemKind> = Vec::new();

    // Any job on the remote, a Quick Run's too, marks it busy.
    let has_jobs = snapshot.active_job_remotes.iter().any(|r| r == remote);

    let job_profiles = remote_summary
        .profiles
        .iter()
        .filter(|(op, _)| op.is_transfer())
        .flat_map(|(_, profiles)| profiles);
    let (active_profiles, total_profiles) = job_profiles.fold((0, 0), |(active, total), p| {
        (active + usize::from(p.is_active), total + 1)
    });

    let job_status_text = if total_profiles > 0 {
        t!(
            "tray.jobsCount",
            "active" => &active_profiles.to_string(),
            "total" => &total_profiles.to_string()
        )
    } else {
        t!("tray.jobsNone")
    };

    submenu_items.push(MenuItemKind::Check(CheckItem {
        id: format!("status__{remote}"),
        label: job_status_text,
        enabled: false,
        checked: active_profiles > 0,
    }));
    submenu_items.push(MenuItemKind::Separator);

    for action in &remote_summary.primary_actions {
        let Ok(op) = action.parse::<OperationType>() else {
            continue;
        };
        submenu_items.push(MenuItemKind::Submenu(build_profile_submenu(
            remote,
            op,
            remote_summary.profiles_for(op),
        )));
    }

    submenu_items.push(MenuItemKind::Separator);

    let mounted_profiles: Vec<&TrayProfileSummary> = remote_summary
        .profiles_for(OperationType::Mount)
        .iter()
        .filter(|p| p.is_active)
        .collect();
    let is_mounted = !mounted_profiles.is_empty();
    let is_serving = remote_summary
        .profiles_for(OperationType::Serve)
        .iter()
        .any(|p| p.is_active);

    if is_mounted {
        if let [only] = mounted_profiles.as_slice() {
            submenu_items.push(MenuItemKind::Regular(RegularItem {
                id: TrayAction::Browse(remote.clone(), only.name.clone()).to_id(),
                label: t!("tray.browse"),
                enabled: true,
            }));
        } else {
            let items = mounted_profiles
                .iter()
                .map(|p| {
                    MenuItemKind::Regular(RegularItem {
                        id: TrayAction::Browse(remote.clone(), p.name.clone()).to_id(),
                        label: p.name.clone(),
                        enabled: true,
                    })
                })
                .collect();
            submenu_items.push(MenuItemKind::Submenu(SubmenuPlan {
                label: t!("tray.browse"),
                enabled: true,
                items,
            }));
        }
    } else {
        submenu_items.push(MenuItemKind::Regular(RegularItem {
            id: TrayAction::BrowseInApp(remote.clone()).to_id(),
            label: t!("tray.browseInApp"),
            enabled: true,
        }));
    }

    let display_name = if remote.chars().count() > 20 {
        let truncated: String = remote.chars().take(17).collect();
        format!("{truncated}...")
    } else {
        remote.clone()
    };

    let indicators = [
        is_mounted.then_some("🗃️"),
        has_jobs.then_some("🔄"),
        is_serving.then_some("📡"),
    ]
    .into_iter()
    .flatten()
    .collect::<Vec<_>>()
    .join(" ");

    let submenu_label = if indicators.is_empty() {
        display_name
    } else {
        format!("{display_name} {indicators}")
    };

    SubmenuPlan {
        label: submenu_label,
        enabled: true,
        items: submenu_items,
    }
}

/// A toggle entry: "● name ▸ stop" while active, "  name ▸ start" otherwise.
fn toggle_item(
    name: &str,
    active: bool,
    action: &TrayAction,
    start_key: &str,
    stop_key: &str,
) -> MenuItemKind {
    let label = if active {
        format!("● {name} ▸ {}", t!(stop_key))
    } else {
        format!("  {name} ▸ {}", t!(start_key))
    };
    MenuItemKind::Regular(RegularItem {
        id: action.to_id(),
        label,
        enabled: true,
    })
}

/// A submenu labelled "<active>/<total>" through `count_key`, disabled when empty.
fn counted_submenu(count_key: &str, active: usize, items: Vec<MenuItemKind>) -> SubmenuPlan {
    SubmenuPlan {
        label: t!(
            count_key,
            "active" => &active.to_string(),
            "total" => &items.len().to_string()
        ),
        enabled: !items.is_empty(),
        items,
    }
}

fn build_profile_submenu(
    remote: &str,
    op: OperationType,
    profiles: &[TrayProfileSummary],
) -> SubmenuPlan {
    let (start_key, stop_key) = if op == OperationType::Mount {
        ("tray.mount", "tray.unmount")
    } else {
        ("tray.start", "tray.stop")
    };
    let items = profiles
        .iter()
        .map(|p| {
            let action = if p.is_active {
                TrayAction::StopProfile(op, remote.to_string(), p.name.clone())
            } else {
                TrayAction::StartProfile(op, remote.to_string(), p.name.clone())
            };
            toggle_item(&p.name, p.is_active, &action, start_key, stop_key)
        })
        .collect();
    let active = profiles.iter().filter(|p| p.is_active).count();
    counted_submenu(count_label_key(op), active, items)
}

/// Spelled out (not formatted from the operation name) so the i18n audit sees each key.
fn count_label_key(op: OperationType) -> &'static str {
    match op {
        OperationType::Mount => "tray.mountCount",
        OperationType::Sync => "tray.syncCount",
        OperationType::Copy => "tray.copyCount",
        OperationType::Move => "tray.moveCount",
        OperationType::Bisync => "tray.bisyncCount",
        OperationType::Serve => "tray.serveCount",
        OperationType::Check => "tray.checkCount",
        OperationType::Delete => "tray.deleteCount",
        OperationType::Copyurl => "tray.copyurlCount",
        OperationType::Archivecreate => "tray.archivecreateCount",
        OperationType::Cryptcheck => "tray.cryptcheckCount",
        OperationType::Index => "tray.indexCount",
    }
}

fn build_runs_submenu(
    runs: &[&TrayRunSummary],
    count_key: &str,
    start: fn(String) -> TrayAction,
    stop: fn(String) -> TrayAction,
) -> SubmenuPlan {
    let items = runs
        .iter()
        .map(|run| {
            let make = if run.is_active { stop } else { start };
            let action = make(run.id.clone());
            toggle_item(&run.name, run.is_active, &action, "tray.start", "tray.stop")
        })
        .collect();
    let active = runs.iter().filter(|run| run.is_active).count();
    counted_submenu(count_key, active, items)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn locked_menu_only_exposes_open_and_quit() {
        for (web_ui, label) in [(false, t!("tray.showApp")), (true, t!("tray.openWebUI"))] {
            let plan = MenuPlan::locked(web_ui);
            assert_eq!(plan.items.len(), 2);
            let MenuItemKind::Regular(first) = &plan.items[0] else {
                panic!("unexpected locked menu item")
            };
            assert_eq!(first.id, TrayAction::ShowApp.to_id());
            assert_eq!(first.label, label);
            for item in plan.items {
                let MenuItemKind::Regular(item) = item else {
                    panic!("unexpected locked menu item")
                };
                assert!(TrayAction::from_id(&item.id).unwrap().allowed_when_locked());
            }
        }
        assert!(!TrayAction::OpenFileBrowser.allowed_when_locked());
        assert!(!TrayAction::StopAllJobs.allowed_when_locked());
        assert!(!TrayAction::StartQuickRun("example".into()).allowed_when_locked());
    }

    fn profile(name: &str, is_active: bool) -> TrayProfileSummary {
        TrayProfileSummary {
            name: name.into(),
            is_active,
        }
    }

    fn remote(name: &str, show_on_tray: bool) -> TrayRemoteSummary {
        TrayRemoteSummary {
            name: name.into(),
            show_on_tray,
            primary_actions: vec!["sync".into(), "mount".into(), "not-an-operation".into()],
            profiles: vec![
                (
                    OperationType::Sync,
                    vec![profile("A", true), profile("B", false)],
                ),
                (OperationType::Mount, vec![profile("M", true)]),
            ],
        }
    }

    fn snapshot(remotes: Vec<TrayRemoteSummary>) -> TraySnapshot {
        TraySnapshot {
            remotes,
            ..TraySnapshot::default()
        }
    }

    fn collect_ids(items: &[MenuItemKind], ids: &mut Vec<String>) {
        for item in items {
            match item {
                MenuItemKind::Regular(item) => ids.push(item.id.clone()),
                MenuItemKind::Submenu(submenu) => collect_ids(&submenu.items, ids),
                _ => {}
            }
        }
    }

    fn plan_ids(snapshot: &TraySnapshot, max_items: usize) -> Vec<String> {
        let mut ids = Vec::new();
        collect_ids(&MenuPlan::build(snapshot, max_items, false).items, &mut ids);
        ids
    }

    #[test]
    fn running_profiles_offer_stop_and_idle_ones_offer_start() {
        let ids = plan_ids(&snapshot(vec![remote("r", true)]), 10);
        let has = |action: TrayAction| ids.contains(&action.to_id());
        let (r, s, m) = ("r".to_string(), OperationType::Sync, OperationType::Mount);

        assert!(has(TrayAction::StopProfile(s, r.clone(), "A".into())));
        assert!(!has(TrayAction::StartProfile(s, r.clone(), "A".into())));
        assert!(has(TrayAction::StartProfile(s, r.clone(), "B".into())));
        assert!(has(TrayAction::StopProfile(m, r.clone(), "M".into())));
        // A mounted remote is browsed through its mount, not in the app.
        assert!(has(TrayAction::Browse(r.clone(), "M".into())));
        assert!(!has(TrayAction::BrowseInApp(r)));
        assert!(has(TrayAction::Quit));
    }

    #[test]
    fn unmounted_remotes_browse_in_the_app() {
        let mut idle = remote("r", true);
        idle.profiles[1].1[0].is_active = false;
        let ids = plan_ids(&snapshot(vec![idle]), 10);
        assert!(ids.contains(&TrayAction::BrowseInApp("r".into()).to_id()));
    }

    #[test]
    fn hidden_and_surplus_remotes_are_left_out() {
        let remotes = vec![
            remote("one", true),
            remote("hidden", false),
            remote("two", true),
        ];
        let all = plan_ids(&snapshot(remotes.clone()), 10);
        let browse =
            |name: &str| all.contains(&TrayAction::Browse(name.into(), "M".into()).to_id());
        assert!(browse("one") && browse("two") && !browse("hidden"));

        let limited = plan_ids(&snapshot(remotes), 1);
        assert!(limited.contains(&TrayAction::Browse("one".into(), "M".into()).to_id()));
        assert!(!limited.contains(&TrayAction::Browse("two".into(), "M".into()).to_id()));
    }

    fn regular<'a>(items: &'a [MenuItemKind], action: &TrayAction) -> Option<&'a RegularItem> {
        let id = action.to_id();
        items.iter().find_map(|item| match item {
            MenuItemKind::Regular(item) if item.id == id => Some(item),
            _ => None,
        })
    }

    #[test]
    fn stop_all_entries_stay_without_remotes_and_are_enabled_by_running_work() {
        let idle = MenuPlan::build(&snapshot(vec![]), 0, false);
        for action in [
            TrayAction::UnmountAll,
            TrayAction::StopAllJobs,
            TrayAction::StopAllServes,
        ] {
            assert!(
                !regular(&idle.items, &action).unwrap().enabled,
                "{action:?}"
            );
        }

        let busy = TraySnapshot {
            active_job_remotes: vec!["hidden".into()],
            mount_count: 1,
            serve_count: 1,
            ..TraySnapshot::default()
        };
        let plan = MenuPlan::build(&busy, 0, false);
        for action in [
            TrayAction::UnmountAll,
            TrayAction::StopAllJobs,
            TrayAction::StopAllServes,
        ] {
            assert!(regular(&plan.items, &action).unwrap().enabled, "{action:?}");
        }
    }

    #[test]
    fn the_job_count_counts_running_profiles_not_every_job_on_the_remote() {
        // One of two sync profiles runs, and a Quick Run adds two more jobs on the remote.
        let busy = TraySnapshot {
            active_job_remotes: vec!["r".into(), "r".into(), "r".into()],
            ..snapshot(vec![remote("r", true)])
        };
        let plan = MenuPlan::build(&busy, 10, false);
        let MenuItemKind::Submenu(submenu) = &plan.items[3] else {
            panic!("expected the remote's submenu")
        };
        let MenuItemKind::Check(status) = &submenu.items[0] else {
            panic!("expected the status entry")
        };
        let expected = t!("tray.jobsCount", "active" => "1", "total" => "2");
        assert_eq!(status.label, expected);
        assert!(status.checked);
        assert!(submenu.label.contains('🔄'));
    }
}
