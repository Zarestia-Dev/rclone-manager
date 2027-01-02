//! Local actions: scripts, audit log entries and system power.

use chrono::Utc;
use log::info;
use serde_json::{Value, json};

use crate::services::flow::workflow::shell::ShellLine;
use crate::services::flow::workflow::types::{NodeExecutionOutput, WorkflowDefinition};
use tokio_util::sync::CancellationToken;

/// The command of a script node with its arguments, or nothing when it has no command.
pub(crate) fn script_line(config: &Value) -> String {
    let field = |key| {
        config
            .get(key)
            .and_then(Value::as_str)
            .unwrap_or_default()
            .trim()
    };
    let (command, args) = (field("command"), field("args"));
    if command.is_empty() || args.is_empty() {
        command.to_owned()
    } else {
        format!("{command} {args}")
    }
}

/// Executes a local shell command or script node ('exec_script') using the cross-platform Command wrapper.
/// Respects dry_run simulation, working directory, process cancellation, and failOnError.
/// `config` has the values of other nodes filled in, to show; `line` is what runs.
pub(crate) async fn handle_exec_script_node(
    config: &Value,
    line: ShellLine,
    cancel: &CancellationToken,
    dry_run: bool,
) -> Result<NodeExecutionOutput, String> {
    let full_cmd = script_line(config);
    if full_cmd.is_empty() {
        return Err(crate::localized_error!(
            "backendErrors.workflow.missingCommand"
        ));
    }

    let fail_on_error = config
        .get("failOnError")
        .and_then(Value::as_bool)
        .unwrap_or(true);

    let working_dir = config
        .get("workingDir")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());

    if dry_run {
        info!("Workflow dry_run enabled; simulating exec_script: '{full_cmd}'");
        return Ok(NodeExecutionOutput::new(json!({
            "exitCode": 0,
            "stdout": crate::t!("backendErrors.workflow.dryRunScript", "command" => full_cmd),
            "stderr": "",
            "success": true,
            "dryRun": true,
            "simulated": true
        })));
    }

    if cancel.is_cancelled() {
        return Err(crate::localized_error!("backendErrors.workflow.cancelled"));
    }

    let (shell, flags): (_, &[&str]) = if !cfg!(target_os = "windows") {
        ("sh", &["-c"])
    } else if line.values.is_empty() {
        ("cmd", &["/C"])
    } else {
        ("cmd", &["/V:ON", "/C"])
    };
    let mut cmd = crate::utils::process::command::command(shell);
    cmd.args(flags).arg(&line.text).envs(line.values);
    if let Some(dir) = working_dir {
        cmd.current_dir(dir);
    }

    #[cfg(unix)]
    cmd.process_group(0);
    let spawn_failed = |error: std::io::Error| {
        crate::localized_error!(
            "backendErrors.workflow.spawnFailed",
            "command" => config["command"].as_str().unwrap_or_default(),
            "error" => error
        )
    };
    let child = cmd.spawn().map_err(spawn_failed)?;
    let pid = child.id();
    let finished = child.wait_with_output();
    tokio::pin!(finished);
    let output = tokio::select! {
        output = &mut finished => output.map_err(spawn_failed)?,
        () = cancel.cancelled() => {
            if let Some(pid) = pid {
                kill_tree(pid).await;
            }
            return Err(crate::localized_error!("backendErrors.workflow.cancelled"));
        }
    };

    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).to_string();
    let exit_code = output.status.code().unwrap_or(-1);
    let is_success = output.status.success();

    let trimmed_stdout = stdout.trim().to_string();
    let trimmed_stderr = stderr.trim().to_string();
    let primary_output = if !trimmed_stdout.is_empty() {
        trimmed_stdout
    } else {
        trimmed_stderr
    };

    let summary = if is_success {
        crate::t!("backendErrors.workflow.scriptCompleted", "code" => exit_code)
    } else {
        crate::t!(
            "backendErrors.workflow.scriptFailed",
            "code" => exit_code,
            "stderr" => stderr
        )
    };

    let result_json = json!({
        "exitCode": exit_code,
        "stdout": stdout,
        "stderr": stderr,
        "output": primary_output,
        "summary": summary,
        "success": is_success,
        "status": if is_success { "success" } else { "failed" },
        "tolerated": !is_success && !fail_on_error,
    });

    if !is_success && fail_on_error {
        return Err(crate::localized_error!(
            "backendErrors.workflow.commandFailed",
            "code" => exit_code,
            "stderr" => stderr
        ));
    }

    Ok(NodeExecutionOutput::new(result_json))
}

/// Ends a script's shell together with the programs it started, which would otherwise go on.
/// The shell leads a process group of its own.
#[cfg(unix)]
async fn kill_tree(pid: u32) {
    // SAFETY: only sends a signal. The shell is not waited for yet, so its id is still its own.
    unsafe { libc::kill(-(pid as libc::pid_t), libc::SIGKILL) };
}

#[cfg(windows)]
async fn kill_tree(pid: u32) {
    let pid = pid.to_string();
    let _ = crate::utils::process::command::command("taskkill")
        .args(["/T", "/F", "/PID", &pid])
        .status()
        .await;
}

/// Writes a line to the application log on behalf of the workflow.
pub(crate) fn log_audit_node(workflow: &WorkflowDefinition, config: &Value) -> NodeExecutionOutput {
    let message = config
        .get("message")
        .and_then(Value::as_str)
        .map(str::to_owned)
        .unwrap_or_else(|| crate::t!("backendErrors.workflow.auditDefaultMessage"));

    let severity = config
        .get("severity")
        .and_then(Value::as_str)
        .unwrap_or("info");

    match severity {
        "error" => log::error!("[Workflow Audit] [{}] {message}", workflow.name),
        "warn" | "warning" => log::warn!("[Workflow Audit] [{}] {message}", workflow.name),
        _ => log::info!("[Workflow Audit] [{}] {message}", workflow.name),
    }

    NodeExecutionOutput::new(json!({
        "logged": true,
        "message": message,
        "severity": severity,
        "timestamp": Utc::now().to_rfc3339()
    }))
}

/// Sleeps, shuts down or locks the system.
#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub(crate) async fn system_power_node(
    config: &Value,
    dry_run: bool,
) -> Result<NodeExecutionOutput, String> {
    let action = config
        .get("action")
        .and_then(Value::as_str)
        .unwrap_or("sleep");

    info!("System power action requested: {action} (dry_run: {dry_run})");

    if dry_run {
        info!("Dry-run simulation: skipping actual system power action '{action}'");
        return Ok(NodeExecutionOutput::new(json!({
            "powerAction": action,
            "executed": false,
            "dryRun": true,
            "message": crate::t!("backendErrors.workflow.dryRunPower", "action" => action)
        })));
    }

    crate::services::power::actions::execute_system_power(action.to_owned())
        .await
        .map_err(|e| {
            crate::localized_error!(
                "backendErrors.workflow.systemPowerFailed",
                "action" => action,
                "error" => e
            )
        })?;

    Ok(NodeExecutionOutput::new(json!({
        "powerAction": action,
        "executed": true
    })))
}

#[cfg(test)]
mod tests {

    use serde_json::json;

    use super::*;
    use crate::services::flow::workflow::shell::shell_line;

    async fn run(config: &Value, dry_run: bool) -> Result<NodeExecutionOutput, String> {
        let line = shell_line(&script_line(config), |_| None);
        handle_exec_script_node(config, line, &CancellationToken::new(), dry_run).await
    }

    /// What a node read from another one is never run, whatever quotes the user put around it.
    #[tokio::test]
    async fn test_exec_script_does_not_run_values() {
        let (value, templates): (_, &[&str]) = if cfg!(windows) {
            (
                "a & echo RAN | b",
                &["echo {{prev.name}}", "echo \"{{prev.name}}\""],
            )
        } else {
            (
                "a'b\"; echo RAN; $(echo RAN) `echo RAN` | c",
                &[
                    "echo {{prev.name}}",
                    "echo \"{{prev.name}}\"",
                    "echo '{{prev.name}}'",
                    "echo \"$(printf %s '{{prev.name}}')\"",
                ],
            )
        };
        for template in templates {
            let config = json!({ "command": template });
            let line = shell_line(template, |_| Some(value.to_owned()));
            let result = handle_exec_script_node(&config, line, &CancellationToken::new(), false)
                .await
                .expect("echo should succeed");
            let stdout = result.value["stdout"].as_str().unwrap().trim();
            // `cmd` prints the quotes and how they were passed to it.
            assert_eq!(stdout.trim_matches(['"', '\\']), value, "{template}");
        }
    }

    #[tokio::test]
    async fn test_exec_script_dry_run() {
        let config = json!({
            "command": "rm -rf /critical/data",
            "args": "--no-preserve-root",
            "failOnError": true
        });

        let result = run(&config, true)
            .await
            .expect("dry-run should succeed safely");

        assert_eq!(result.value["dryRun"], true);
        assert_eq!(result.value["simulated"], true);
        assert_eq!(result.value["exitCode"], 0);
        assert_eq!(result.value["success"], true);
        let stdout = result.value["stdout"].as_str().unwrap();
        assert!(stdout.contains(
            "[dry_run] Simulated execution of: rm -rf /critical/data --no-preserve-root"
        ));
    }

    #[tokio::test]
    async fn test_exec_script_missing_command() {
        let config = json!({ "command": "   ", "args": "-a" });

        let result = run(&config, false).await;
        assert!(result.is_err());
        assert!(
            result
                .unwrap_err()
                .contains("backendErrors.workflow.missingCommand")
        );
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn test_exec_script_cannot_read_config_password() {
        use crate::services::security::rclone_env;

        // Never cleared: another test clearing it mid-run would let this one pass for nothing.
        rclone_env::set_config_password("exec-test-secret");
        let config = json!({ "command": "printf '[%s]' \"$RCLONE_CONFIG_PASS\"" });
        let result = run(&config, false).await.expect("printf should succeed");

        assert_eq!(result.value["stdout"], "[]");
    }

    #[tokio::test]
    async fn test_exec_script_success() {
        let config = json!({
            "command": "echo",
            "args": "hello_from_test"
        });

        let result = run(&config, false)
            .await
            .expect("echo command should succeed");

        assert_eq!(result.value["exitCode"], 0);
        assert_eq!(result.value["success"], true);
        let stdout = result.value["stdout"].as_str().unwrap();
        assert!(stdout.contains("hello_from_test"));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_stopped_script_leaves_no_program_running() {
        let directory = tempfile::tempdir().unwrap();
        let ticks = directory.path().join("ticks");
        let count = || std::fs::read_to_string(&ticks).unwrap_or_default().len();
        let config = json!({
            "command": "(while true; do printf x >> ticks; sleep 0.05; done) | cat",
            "workingDir": directory.path(),
        });
        let cancel = CancellationToken::new();
        let line =
            crate::services::flow::workflow::shell::shell_line(&script_line(&config), |_| None);
        let script = handle_exec_script_node(&config, line, &cancel, false);
        let stop = async {
            while count() < 2 {
                tokio::time::sleep(std::time::Duration::from_millis(20)).await;
            }
            cancel.cancel();
        };
        let (stopped, ()) = tokio::join!(script, stop);
        assert!(
            stopped
                .unwrap_err()
                .contains("backendErrors.workflow.cancelled")
        );
        let at_stop = count();
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        assert_eq!(count(), at_stop);
    }

    #[tokio::test]
    async fn test_exec_script_fail_on_error_true() {
        let config = json!({
            "command": "exit 42",
            "failOnError": true
        });

        let result = run(&config, false).await;
        assert!(result.is_err());
        let err_msg = result.unwrap_err();
        assert!(err_msg.contains("backendErrors.workflow.commandFailed"));
    }

    #[tokio::test]
    async fn test_exec_script_fail_on_error_false() {
        let config = json!({
            "command": "exit 42",
            "failOnError": false
        });

        let result = run(&config, false)
            .await
            .expect("should not error when failOnError is false");

        assert_eq!(result.value["success"], false);
        assert!(!super::super::failed(&result.value));
        assert_ne!(result.value["exitCode"], 0);
    }
}
