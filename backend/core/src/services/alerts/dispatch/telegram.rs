use crate::services::alerts::{
    dispatch::send_with_retry, template::TemplateContext, types::TelegramAction,
};
use serde_json::json;

/// Send a Telegram message using official Bot API ("bot") or Bot-less CallMeBot API ("botless").
pub async fn dispatch(
    action: &TelegramAction,
    ctx: &TemplateContext,
    client: &reqwest::Client,
) -> Result<(), String> {
    let body = ctx.render(&action.body_template);

    if action.mode == "botless" {
        // Bot-less mode via CallMeBot API
        let user = if action.chat_id.starts_with('@') {
            action.chat_id.clone()
        } else {
            format!("@{}", action.chat_id)
        };

        send_with_retry(
            &format!("Telegram (Bot-less) '{}'", action.common.name),
            action.retry_count,
            action.timeout_secs,
            || {
                client
                    .get("https://api.callmebot.com/text.php")
                    .query(&[("user", &user), ("text", &body)])
            },
        )
        .await
    } else {
        // Official Bot API mode
        let url = format!(
            "https://api.telegram.org/bot{}/sendMessage",
            action.bot_token
        );
        let payload = bot_api_payload(action, &body);

        send_with_retry(
            &format!("Telegram '{}'", action.common.name),
            action.retry_count,
            action.timeout_secs,
            || client.post(&url).json(&payload),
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
