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
        payload["message_thread_id"] = json!(topic_id.get());
    }
    payload
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bot_api_payload_uses_the_saved_topic_id_as_an_integer() {
        let mut settings = serde_json::to_value(TelegramAction::default()).unwrap();
        settings["chat_id"] = json!("-1001234567890");
        settings["message_thread_id"] = json!(37);
        let action: TelegramAction = serde_json::from_value(settings).unwrap();
        assert_eq!(
            serde_json::to_value(&action).unwrap()["message_thread_id"],
            37
        );

        assert_eq!(
            bot_api_payload(&action, "Job finished"),
            json!({
                "chat_id": "-1001234567890",
                "text": "Job finished",
                "message_thread_id": 37,
            })
        );
    }

    #[test]
    fn invalid_topic_ids_cannot_be_read_from_settings() {
        for invalid in [json!(0), json!(-1), json!(1.5), json!(2_147_483_648_i64)] {
            let mut settings = serde_json::to_value(TelegramAction::default()).unwrap();
            settings["message_thread_id"] = invalid;
            assert!(serde_json::from_value::<TelegramAction>(settings).is_err());
        }
    }

    #[test]
    fn bot_api_payload_omits_topic_for_an_existing_chat_only_action() {
        let mut settings = serde_json::to_value(TelegramAction::default()).unwrap();
        settings["chat_id"] = json!("@updates");
        let action: TelegramAction = serde_json::from_value(settings).unwrap();

        assert_eq!(
            bot_api_payload(&action, "Job finished"),
            json!({"chat_id": "@updates", "text": "Job finished"})
        );
    }
}
