use std::collections::HashMap;

use handlebars::Handlebars;
use log::warn;
use serde::Serialize;
use serde_json::Value;
use std::sync::LazyLock;

/// Alerts go out as plain text, JSON or a URL, never as HTML, which is what Handlebars escapes
/// `{{…}}` for by itself: a quote in an error arrived as `&quot;`.
fn registry(escape: fn(&str) -> String) -> Handlebars<'static> {
    let mut hbs = Handlebars::new();
    hbs.register_escape_fn(escape);
    hbs
}

static TEXT: LazyLock<Handlebars<'static>> = LazyLock::new(|| registry(handlebars::no_escape));
static JSON: LazyLock<Handlebars<'static>> = LazyLock::new(|| {
    registry(|value| {
        let quoted = Value::from(value).to_string();
        quoted[1..quoted.len() - 1].to_owned()
    })
});
static URL: LazyLock<Handlebars<'static>> =
    LazyLock::new(|| registry(|value| urlencoding::encode(value).into_owned()));

#[derive(Debug, Clone, Serialize)]
pub struct TemplateContext {
    pub title: String,
    pub body: String,
    pub severity: String,
    pub severity_code: u8,
    pub event_kind: String,
    pub remote: String,
    pub profile: String,
    pub backend: String,
    pub operation: String,
    pub origin: crate::utils::types::origin::Origin,
    /// The name of the workflow the event is about; empty for other events.
    pub workflow: String,
    pub timestamp: String,
    pub rule_id: String,
    pub rule_name: String,
    pub source: Option<String>,
    pub destination: Option<String>,
}

impl TemplateContext {
    fn to_json_value(&self) -> Value {
        serde_json::to_value(self).unwrap_or_else(|_| Value::Object(Default::default()))
    }

    fn to_render_value(&self) -> Value {
        let mut val = self.to_json_value();
        let json_str = serde_json::to_string(&val).unwrap_or_default();

        if let Value::Object(ref mut map) = val {
            map.insert("json".to_string(), Value::String(json_str));
        }

        val
    }

    pub fn to_env_map(&self) -> HashMap<String, String> {
        let mut map = HashMap::new();
        map.insert("ALERT_TITLE".to_string(), self.title.clone());
        map.insert("ALERT_BODY".to_string(), self.body.clone());
        map.insert("ALERT_SEVERITY".to_string(), self.severity.clone());
        map.insert(
            "ALERT_SEVERITY_CODE".to_string(),
            self.severity_code.to_string(),
        );
        map.insert("ALERT_EVENT_KIND".to_string(), self.event_kind.clone());
        map.insert("ALERT_REMOTE".to_string(), self.remote.clone());
        map.insert("ALERT_PROFILE".to_string(), self.profile.clone());
        map.insert("ALERT_BACKEND".to_string(), self.backend.clone());
        map.insert("ALERT_OPERATION".to_string(), self.operation.clone());
        map.insert("ALERT_ORIGIN".to_string(), self.origin.as_str().to_owned());
        map.insert("ALERT_WORKFLOW".to_string(), self.workflow.clone());
        map.insert("ALERT_TIMESTAMP".to_string(), self.timestamp.clone());
        map.insert("ALERT_RULE_ID".to_string(), self.rule_id.clone());
        map.insert("ALERT_RULE_NAME".to_string(), self.rule_name.clone());
        map.insert(
            "ALERT_SOURCE".to_string(),
            self.source.clone().unwrap_or_default(),
        );
        map.insert(
            "ALERT_DESTINATION".to_string(),
            self.destination.clone().unwrap_or_default(),
        );

        let json_val = self.to_json_value();
        if let Ok(json_str) = serde_json::to_string(&json_val) {
            map.insert("ALERT_JSON".to_string(), json_str);
        }

        map
    }

    pub fn get_available_keys() -> Vec<String> {
        vec![
            "title".to_string(),
            "body".to_string(),
            "severity".to_string(),
            "severity_code".to_string(),
            "event_kind".to_string(),
            "remote".to_string(),
            "profile".to_string(),
            "backend".to_string(),
            "operation".to_string(),
            "origin".to_string(),
            "workflow".to_string(),
            "timestamp".to_string(),
            "rule_id".to_string(),
            "rule_name".to_string(),
            "source".to_string(),
            "destination".to_string(),
            "json".to_string(),
        ]
    }

    /// Renders plain text: a subject, a chat message, a header.
    pub fn render(&self, template: &str) -> String {
        self.render_with(&TEXT, template)
    }

    /// Renders a message body, which is JSON when it reads as JSON with the values escaped for
    /// it: a quote or a line break in an error must not break the message.
    pub fn render_body(&self, template: &str) -> String {
        let json = self.render_with(&JSON, template);
        if serde_json::from_str::<serde::de::IgnoredAny>(&json).is_ok() {
            json
        } else {
            self.render(template)
        }
    }

    /// Renders a URL, whose parts the values may not end or add to.
    pub fn render_url(&self, template: &str) -> String {
        self.render_with(&URL, template)
    }

    fn render_with(&self, registry: &Handlebars, template: &str) -> String {
        let data = self.to_render_value();

        match registry.render_template(template, &data) {
            Ok(rendered) => rendered,
            Err(e) => {
                warn!("Alert template render failed: {e}");
                template.to_string()
            }
        }
    }
}

#[cfg(test)]
impl TemplateContext {
    pub fn sample() -> Self {
        Self {
            title: "Title".to_string(),
            body: "Body".to_string(),
            severity: "warning".to_string(),
            severity_code: 2,
            event_kind: "event.kind".to_string(),
            remote: "remote".to_string(),
            profile: "profile".to_string(),
            backend: "backend".to_string(),
            operation: "upload".to_string(),
            origin: crate::utils::types::origin::Origin::Internal,
            workflow: "Nightly".to_string(),
            timestamp: "2026-05-06T00:00:00Z".to_string(),
            rule_id: "rule-id".to_string(),
            rule_name: "rule-name".to_string(),
            source: Some("source".to_string()),
            destination: Some("destination".to_string()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::TemplateContext;
    use serde_json::Value;

    #[test]
    fn render_exposes_json_for_templates() {
        let ctx = TemplateContext::sample();
        let rendered = ctx.render_body(r#"{"payload": {{{json}}}}"#);

        let parsed: Value = serde_json::from_str(&rendered).expect("rendered JSON should parse");
        let expected_json = serde_json::to_string(&serde_json::json!({
            "title": "Title",
            "body": "Body",
            "severity": "warning",
            "severity_code": 2,
            "event_kind": "event.kind",
            "remote": "remote",
            "profile": "profile",
            "backend": "backend",
            "operation": "upload",
            "origin": "internal",
            "workflow": "Nightly",
            "timestamp": "2026-05-06T00:00:00Z",
            "rule_id": "rule-id",
            "rule_name": "rule-name",
            "source": "source",
            "destination": "destination"
        }))
        .expect("plain context JSON should serialize");

        let expected_value: Value =
            serde_json::from_str(&expected_json).expect("plain context JSON should parse");

        assert_eq!(parsed["payload"], expected_value);
    }

    #[test]
    fn values_arrive_as_they_are_and_never_break_the_message() {
        let ctx = TemplateContext {
            title: "Sync of \"R&D\" failed".to_string(),
            body: "can't open <a>:\n\"C:\\x\" = şarkı".to_string(),
            ..TemplateContext::sample()
        };
        let text = format!("{}: {}", ctx.title, ctx.body);
        assert_eq!(ctx.render("{{title}}: {{body}}"), text);
        assert_eq!(ctx.render_body("{{title}}: {{body}}"), text);

        let json =
            ctx.render_body(r#"{"text": "*{{title}}*\n{{body}}", "code": {{severity_code}}}"#);
        let json: Value = serde_json::from_str(&json).expect("the body stays JSON");
        assert_eq!(json["text"], format!("*{}*\n{}", ctx.title, ctx.body));
        assert_eq!(json["code"], 2);

        // The whole event works with two braces as well as with three.
        for body in ["{{json}}", "{{{json}}}"] {
            let event: Value = serde_json::from_str(&ctx.render_body(body)).unwrap();
            assert_eq!(event["body"], ctx.body);
        }

        assert_eq!(
            ctx.render_url("https://ntfy.example/x?title={{title}}&p=1"),
            "https://ntfy.example/x?title=Sync%20of%20%22R%26D%22%20failed&p=1"
        );
    }

    #[test]
    fn env_map_serializes_alert_json_once() {
        let ctx = TemplateContext::sample();
        let env_map = ctx.to_env_map();
        let alert_json = env_map.get("ALERT_JSON").expect("ALERT_JSON should exist");

        let parsed: Value = serde_json::from_str(alert_json).expect("ALERT_JSON should parse");
        assert_eq!(parsed["title"], "Title");
        assert_eq!(parsed["body"], "Body");
        assert!(parsed.get("json").is_none());
    }
}
