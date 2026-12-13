use crate::services::alerts::{
    dispatch::run_with_retry, template::TemplateContext, types::ScriptAction,
};
use crate::utils::process::command::command;
use std::time::Duration;

/// Execute a user-defined script / binary, injecting alert context as
/// environment variables (`ALERT_TITLE`, `ALERT_BODY`, `ALERT_SEVERITY`, …).
pub async fn dispatch(action: &ScriptAction, ctx: &TemplateContext) -> Result<(), String> {
    if action.command.is_empty() {
        return Err(format!(
            "Script action '{}': command path is empty",
            action.common.name
        ));
    }

    let timeout = Duration::from_secs(action.timeout_secs.max(1));
    let env_map = ctx.to_env_map();

    run_with_retry(
        &format!("Script '{}'", action.common.name),
        action.retry_count,
        || {
            let env_map = env_map.clone();
            async move {
                let result = tokio::time::timeout(
                    timeout,
                    command(&action.command)
                        .args(&action.args)
                        .envs(&action.env_vars)
                        .envs(&env_map)
                        .output(),
                )
                .await;

                match result {
                    Ok(Ok(output)) => {
                        if output.status.success() {
                            Ok(())
                        } else {
                            let stderr = String::from_utf8_lossy(&output.stderr);
                            let code = output.status.code().unwrap_or(-1);
                            Err(format!(
                                "Exited with code {code}. stderr: {}",
                                stderr.chars().take(500).collect::<String>()
                            ))
                        }
                    }
                    Ok(Err(e)) => Err(format!("Failed to spawn: {e}")),
                    Err(_) => Err(format!("Timed out after {}s", action.timeout_secs)),
                }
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
}
