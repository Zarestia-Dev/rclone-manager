use crate::services::alerts::{
    dispatch::run_with_retry, template::TemplateContext, types::TelegramAction,
};
use serde_json::json;

/// Send a Telegram message using official Bot API ("bot") or Bot-less CallMeBot API ("botless").
pub async fn dispatch(
    action: &TelegramAction,
    ctx: &TemplateContext,
    client: &reqwest::Client,
) -> Result<(), String> {
    if action.chat_id.is_empty() {
        return Err(format!(
            "Telegram action '{}': chat_id / username is empty",
            action.common.name
        ));
    }

    let is_botless = action.mode == "botless";

    if !is_botless && action.bot_token.is_empty() {
        return Err(format!(
            "Telegram action '{}': bot_token is empty",
            action.common.name
        ));
    }

    let body = ctx.render(&action.body_template);

    if is_botless {
        // Bot-less mode via CallMeBot API
        let user = if action.chat_id.starts_with('@') {
            action.chat_id.clone()
        } else {
            format!("@{}", action.chat_id)
        };

        run_with_retry(
            &format!("Telegram (Bot-less) '{}'", action.common.name),
            action.retry_count,
            || {
                let user = user.clone();
                let body = body.clone();

                async move {
                    let resp = client
                        .get("https://api.callmebot.com/text.php")
                        .query(&[("user", user.as_str()), ("text", body.as_str())])
                        .send()
                        .await
                        .map_err(|e| e.to_string())?;

                    let status = resp.status();
                    if status.is_success() {
                        return Ok(());
                    }

                    Err(format!(
                        "HTTP {}: {}",
                        status.as_u16(),
                        resp.text().await.unwrap_or_default()
                    ))
                }
            },
        )
        .await
    } else {
        // Official Bot API mode
        let api_url = format!("https://api.telegram.org/bot{}/", action.bot_token);

        run_with_retry(
            &format!("Telegram '{}'", action.common.name),
            action.retry_count,
            || {
                let api_url = api_url.clone();
                let body = body.clone();

                async move {
                    let resp = client
                        .post(format!("{api_url}sendMessage"))
                        .json(&bot_api_payload(action, &body))
                        .send()
                        .await
                        .map_err(|e| e.to_string())?;

                    let status = resp.status();
                    if status.is_success() {
                        return Ok(());
                    }

                    Err(format!(
                        "HTTP {}: {}",
                        status.as_u16(),
                        resp.text().await.unwrap_or_default()
                    ))
                }
            },
        )
        .await
    }
}

fn bot_api_payload(action: &TelegramAction, body: &str) -> serde_json::Value {
    let mut payload = json!({
        "chat_id": action.chat_id,
        "text": body,
    });
    if let Some(topic_id) = action.message_thread_id {
        payload["message_thread_id"] = json!(topic_id);
    }
    payload
}

#[cfg(test)]
mod tests {
    use super::*;

    fn action(chat_id: &str, topic_id: Option<u32>) -> TelegramAction {
        TelegramAction {
            chat_id: chat_id.to_string(),
            message_thread_id: topic_id,
            ..TelegramAction::default()
        }
    }

    #[test]
    fn payload_carries_the_topic_as_an_integer() {
        assert_eq!(
            bot_api_payload(&action("-1001234567890", Some(37)), "Job finished"),
            json!({
                "chat_id": "-1001234567890",
                "text": "Job finished",
                "message_thread_id": 37,
            })
        );
    }

    #[test]
    fn payload_without_a_topic_is_unchanged() {
        assert_eq!(
            bot_api_payload(&action("@updates", None), "Job finished"),
            json!({"chat_id": "@updates", "text": "Job finished"})
        );
    }

    #[test]
    fn actions_saved_before_topics_existed_load_without_one() {
        let saved = serde_json::to_value(action("@updates", None)).unwrap();
        assert!(saved.get("message_thread_id").is_none());
        let loaded: TelegramAction = serde_json::from_value(saved).unwrap();
        assert_eq!(loaded.message_thread_id, None);
    }

    #[test]
    fn topic_survives_save_and_load() {
        let saved = serde_json::to_value(action("@updates", Some(37))).unwrap();
        let loaded: TelegramAction = serde_json::from_value(saved).unwrap();
        assert_eq!(loaded.message_thread_id, Some(37));
    }
}
