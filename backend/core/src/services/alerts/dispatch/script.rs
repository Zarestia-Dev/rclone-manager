use crate::services::alerts::{
    dispatch::run_with_retry, template::TemplateContext, types::ScriptAction,
};
use crate::utils::process::command::command;

/// Execute a user-defined script / binary, injecting alert context as
/// environment variables (`ALERT_TITLE`, `ALERT_BODY`, `ALERT_SEVERITY`, …).
pub async fn dispatch(action: &ScriptAction, ctx: &TemplateContext) -> Result<(), String> {
    let env_map = ctx.to_env_map();

    run_with_retry(
        &format!("Script '{}'", action.common.name),
        action.retry_count,
        action.timeout_secs,
        || {
            let env_map = env_map.clone();
            async move {
                let output = command(&action.command)
                    .args(&action.args)
                    .envs(&action.env_vars)
                    .envs(&env_map)
                    .output()
                    .await
                    .map_err(|e| {
                        crate::localized_error!(
                            "backendErrors.workflow.spawnFailed",
                            "command" => action.command,
                            "error" => e
                        )
                    })?;
                if output.status.success() {
                    return Ok(());
                }
                let stderr = String::from_utf8_lossy(&output.stderr);
                let code = output.status.code().unwrap_or(-1);
                Err(crate::localized_error!(
                    "backendErrors.workflow.scriptFailed",
                    "code" => code,
                    "stderr" => stderr.chars().take(500).collect::<String>()
                ))
            }
        },
    )
    .await
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::services::security::rclone_env;

    fn context() -> TemplateContext {
        TemplateContext {
            title: String::new(),
            body: String::new(),
            severity: "info".to_string(),
            severity_code: 0,
            event_kind: String::new(),
            remote: String::new(),
            profile: String::new(),
            backend: String::new(),
            operation: String::new(),
            origin: crate::utils::types::origin::Origin::Internal,
            workflow: String::new(),
            timestamp: String::new(),
            rule_id: String::new(),
            rule_name: String::new(),
            source: None,
            destination: None,
        }
    }

    #[tokio::test]
    async fn script_cannot_read_config_password() {
        // Never cleared: another test clearing it mid-run would let this one pass for nothing.
        rclone_env::set_config_password("alert-test-secret");
        let action = ScriptAction {
            command: "sh".to_string(),
            args: vec![
                "-c".to_string(),
                "test -z \"$RCLONE_CONFIG_PASS\"".to_string(),
            ],
            ..ScriptAction::default()
        };
        let result = dispatch(&action, &context()).await;

        assert_eq!(result, Ok(()));
    }

    #[tokio::test]
    async fn a_failing_script_reports_its_code_and_its_own_words() {
        let action = ScriptAction {
            command: "sh".to_string(),
            args: vec!["-c".to_string(), "echo broken >&2; exit 3".to_string()],
            ..ScriptAction::default()
        };
        let error = dispatch(&action, &context()).await.unwrap_err();
        let error: serde_json::Value = serde_json::from_str(&error).unwrap();
        assert_eq!(error["key"], "backendErrors.workflow.scriptFailed");
        assert_eq!(error["params"]["code"], "3");
        assert_eq!(error["params"]["stderr"], "broken\n");
    }
}
