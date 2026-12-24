use crate::services::alerts::{
    dispatch::{run_with_retry, send_failed},
    template::TemplateContext,
    types::EmailAction,
};
use crate::utils::http_client::SYSTEM_ROOTS_AVAILABLE;
use lettre::{
    AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor,
    message::{Mailbox, header::ContentType},
    transport::smtp::{
        AsyncSmtpTransportBuilder,
        authentication::Credentials,
        client::{CertificateStore, Tls, TlsParameters},
    },
};

pub async fn dispatch(action: &EmailAction, ctx: &TemplateContext) -> Result<(), String> {
    let subject = ctx.render(&action.subject_template);
    let body = ctx.render(&action.body_template);

    let from = if action.from.is_empty() {
        "rclone-manager@localhost"
    } else {
        &action.from
    };

    let email = Message::builder()
        .from(address(from)?)
        .to(address(&action.to)?)
        .subject(subject)
        .header(ContentType::TEXT_PLAIN)
        .body(body)
        .map_err(send_failed)?;

    let mut mailer_builder = transport(action)?;

    if !action.username.is_empty() {
        mailer_builder = mailer_builder.credentials(Credentials::new(
            action.username.clone(),
            action.password.clone(),
        ));
    }

    let mailer = mailer_builder.build();

    run_with_retry(
        &format!("Email '{}'", action.common.name),
        action.retry_count,
        action.timeout_secs,
        || {
            let mailer = mailer.clone();
            let email = email.clone();
            async move { mailer.send(email).await.map(|_| ()).map_err(send_failed) }
        },
    )
    .await
}

fn address(text: &str) -> Result<Mailbox, String> {
    text.parse().map_err(|e: lettre::address::AddressError| {
        crate::localized_error!(
            "backendErrors.alerts.invalidAddress",
            "address" => text,
            "error" => e
        )
    })
}

fn transport(action: &EmailAction) -> Result<AsyncSmtpTransportBuilder, String> {
    let encryption = action.encryption.as_str();
    let port = match (action.smtp_port, encryption) {
        (0, "tls") => 465,
        (0, "starttls") => 587,
        (0, _) => 25,
        (port, _) => port,
    };
    // The system's certificates, as for HTTP requests: a mail server at home or at work often has
    // one from its own CA.
    let roots = if *SYSTEM_ROOTS_AVAILABLE {
        CertificateStore::Default
    } else {
        CertificateStore::WebpkiRoots
    };
    let parameters = || {
        TlsParameters::builder(action.smtp_server.clone())
            .certificate_store(roots.clone())
            .build()
            .map_err(send_failed)
    };
    let tls = match encryption {
        // On port 465 the server speaks TLS from the first byte; it would wait for it forever
        // while lettre waits for a greeting to send STARTTLS after.
        "tls" | "starttls" if port == 465 => Tls::Wrapper(parameters()?),
        "tls" => Tls::Required(parameters()?),
        "starttls" => Tls::Opportunistic(parameters()?),
        _ => Tls::None,
    };
    Ok(
        AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous(&action.smtp_server)
            .port(port)
            .tls(tls),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;
    use tokio::io::AsyncReadExt;

    /// The first byte the client sends on its own, without a greeting from the server.
    async fn first_byte(encryption: &str, port: u16) -> Option<u8> {
        let server = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let action = EmailAction {
            smtp_server: "127.0.0.1".into(),
            smtp_port: port,
            encryption: encryption.into(),
            ..EmailAction::default()
        };
        // The settings of `port`, sent to the test server instead.
        let mailer = transport(&action)
            .unwrap()
            .port(server.local_addr().unwrap().port())
            .build::<Tokio1Executor>();
        let listen = async {
            let (mut stream, _) = server.accept().await.unwrap();
            tokio::time::timeout(Duration::from_millis(300), stream.read_u8())
                .await
                .ok()?
                .ok()
        };
        tokio::select! {
            byte = listen => byte,
            _ = mailer.test_connection() => panic!("the server never answered"),
        }
    }

    #[test]
    fn a_bad_address_is_named_in_the_error() {
        assert!(address("Someone <me@example.com>").is_ok());
        let error = address("me at example").unwrap_err();
        let error: serde_json::Value = serde_json::from_str(&error).unwrap();
        assert_eq!(error["key"], "backendErrors.alerts.invalidAddress");
        assert_eq!(error["params"]["address"], "me at example");
    }

    #[tokio::test]
    async fn port_465_starts_with_tls_and_other_ports_wait_for_the_greeting() {
        const TLS_HANDSHAKE: u8 = 0x16;
        assert_eq!(first_byte("tls", 465).await, Some(TLS_HANDSHAKE));
        assert_eq!(first_byte("tls", 0).await, Some(TLS_HANDSHAKE));
        assert_eq!(first_byte("tls", 587).await, None);
        assert_eq!(first_byte("starttls", 0).await, None);
        assert_eq!(first_byte("none", 0).await, None);
    }
}
