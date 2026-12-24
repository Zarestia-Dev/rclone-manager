use crate::services::alerts::{
    dispatch::send_with_retry, template::TemplateContext, types::WhatsappAction,
};

/// Send a WhatsApp message using CallMeBot API or a custom gateway.
pub async fn dispatch(
    action: &WhatsappAction,
    ctx: &TemplateContext,
    client: &reqwest::Client,
) -> Result<(), String> {
    let body = ctx.render(&action.body_template);

    let (kind, url) = if action.provider == "custom_gateway" {
        (
            "WhatsApp Gateway",
            action.gateway_url.as_deref().unwrap_or("").trim(),
        )
    } else {
        (
            "WhatsApp (CallMeBot)",
            "https://api.callmebot.com/whatsapp.php",
        )
    };

    send_with_retry(
        &format!("{kind} '{}'", action.common.name),
        action.retry_count,
        action.timeout_secs,
        || {
            client.get(url).query(&[
                ("phone", &action.phone),
                ("text", &body),
                ("apikey", &action.apikey),
            ])
        },
    )
    .await
}
