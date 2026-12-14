use crate::services::alerts::{
    dispatch::run_with_retry, template::TemplateContext, types::MqttAction,
};
use log::debug;
use rumqttc::{
    Outgoing, Transport,
    v5::{AsyncClient, Event, MqttOptions, mqttbytes::QoS, mqttbytes::v5::Packet},
};
use std::time::Duration;

/// Publish a message to an MQTT broker.
///
/// Each message has a connection of its own. Alerts are rare, and a connection kept between
/// them dies: nothing polls it, so it never pings the broker, which drops it after the
/// keep-alive.
pub async fn dispatch(action: &MqttAction, ctx: &TemplateContext) -> Result<(), String> {
    if action.topic.is_empty() {
        return Err(format!(
            "MQTT action '{}': topic is empty",
            action.common.name
        ));
    }

    if action.host.is_empty() {
        return Err(format!(
            "MQTT action '{}': broker host is empty",
            action.common.name
        ));
    }

    let payload = ctx.render(&action.body_template);
    let topic = ctx.render(&action.topic);
    let timeout = Duration::from_secs(action.timeout_secs.max(1));
    let qos = match action.qos {
        1 => QoS::AtLeastOnce,
        2 => QoS::ExactlyOnce,
        _ => QoS::AtMostOnce,
    };

    run_with_retry(
        &format!("MQTT '{}'", action.common.name),
        action.retry_count,
        || {
            let publishing = publish(
                build_mqtt_options(action),
                topic.clone(),
                qos,
                action.retain,
                payload.clone(),
            );
            async move {
                tokio::time::timeout(timeout, publishing)
                    .await
                    .map_err(|_| format!("Timed out after {timeout:?}"))?
            }
        },
    )
    .await?;

    debug!("✅ MQTT: Successfully published message to topic '{topic}'");
    Ok(())
}

/// Connects, publishes and disconnects once the broker has the message: a QoS 0 message when
/// it is written, the others when the broker acknowledges them.
async fn publish(
    options: MqttOptions,
    topic: String,
    qos: QoS,
    retain: bool,
    payload: String,
) -> Result<(), String> {
    let (client, mut eventloop) = AsyncClient::new(options, 10);
    client
        .publish(topic, qos, retain, payload)
        .await
        .map_err(|e| format!("Publish error: {e}"))?;
    let mut disconnecting = false;
    loop {
        let event = eventloop
            .poll()
            .await
            .map_err(|e| format!("Connection error: {e}"))?;
        match event {
            Event::Outgoing(Outgoing::Disconnect) => return Ok(()),
            Event::Outgoing(Outgoing::Publish(_)) if qos == QoS::AtMostOnce => {}
            Event::Incoming(Packet::PubAck(_) | Packet::PubComp(_)) => {}
            _ => continue,
        }
        if !disconnecting {
            disconnecting = true;
            client
                .disconnect()
                .await
                .map_err(|e| format!("Disconnect error: {e}"))?;
        }
    }
}

fn build_mqtt_options(action: &MqttAction) -> MqttOptions {
    // Two alerts may be on their way at once; a client id they shared would make the broker
    // drop the first connection.
    let client_id = format!(
        "rclone-manager-{}",
        &uuid::Uuid::new_v4().simple().to_string()[..8]
    );
    let mut mqttoptions = MqttOptions::new(client_id, &action.host, action.port);
    mqttoptions.set_keep_alive(Duration::from_secs(5));

    if !action.username.is_empty() {
        mqttoptions.set_credentials(action.username.clone(), action.password.clone());
    }

    if action.use_tls {
        use rumqttc::tokio_rustls::rustls;
        // Read from the system once: every message opens a connection of its own.
        static TLS: std::sync::LazyLock<std::sync::Arc<rustls::ClientConfig>> =
            std::sync::LazyLock::new(|| {
                let mut root_store = rustls::RootCertStore::empty();
                for cert in rustls_native_certs::load_native_certs().certs {
                    if let Err(e) = root_store.add(cert) {
                        log::warn!("Failed to add a native cert to MQTT root store: {e}");
                    }
                }
                // reqwest builds on aws-lc-rs and the server on ring, so rustls cannot pick
                // a process default and `ClientConfig::builder()` would panic.
                let provider = std::sync::Arc::new(rustls::crypto::ring::default_provider());
                std::sync::Arc::new(
                    rustls::ClientConfig::builder_with_provider(provider)
                        .with_safe_default_protocol_versions()
                        .expect("ring supports rustls' default protocol versions")
                        .with_root_certificates(root_store)
                        .with_no_client_auth(),
                )
            });
        mqttoptions.set_transport(Transport::tls_with_config(
            rumqttc::TlsConfiguration::Rustls(TLS.clone()),
        ));
    }

    mqttoptions
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::alerts::types::ActionCommon;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::{TcpListener, TcpStream};

    /// The type and the body of the next packet.
    async fn read_packet(stream: &mut TcpStream) -> Option<(u8, u8, Vec<u8>)> {
        let first = stream.read_u8().await.ok()?;
        let (mut length, mut shift) = (0usize, 0);
        loop {
            let byte = stream.read_u8().await.ok()?;
            length |= usize::from(byte & 0x7f) << shift;
            if byte & 0x80 == 0 {
                break;
            }
            shift += 7;
        }
        let mut body = vec![0; length];
        stream.read_exact(&mut body).await.ok()?;
        Some((first >> 4, (first >> 1) & 0b11, body))
    }

    /// A broker that takes one message on each connection and then closes it, as a broker
    /// does with a connection that has been quiet past its keep-alive. Reports what it got.
    async fn broker() -> (u16, tokio::sync::mpsc::UnboundedReceiver<&'static str>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
        crate::utils::spawn(async move {
            while let Ok((mut stream, _)) = listener.accept().await {
                let tx = tx.clone();
                crate::utils::spawn(async move {
                    while let Some((kind, qos, body)) = read_packet(&mut stream).await {
                        match kind {
                            1 => {
                                tx.send("connect").unwrap();
                                stream.write_all(&[0x20, 3, 0, 0, 0]).await.unwrap();
                            }
                            3 => {
                                tx.send("publish").unwrap();
                                if qos == 1 {
                                    // The packet id follows the topic.
                                    let topic = usize::from(u16::from_be_bytes([body[0], body[1]]));
                                    let id = &body[2 + topic..4 + topic];
                                    stream.write_all(&[0x40, 2, id[0], id[1]]).await.unwrap();
                                }
                            }
                            14 => tx.send("disconnect").unwrap(),
                            _ => {}
                        }
                    }
                });
            }
        });
        (port, rx)
    }

    fn action(port: u16, qos: u8) -> MqttAction {
        MqttAction {
            common: ActionCommon {
                id: "mqtt".into(),
                name: "Broker".into(),
                enabled: true,
            },
            host: "127.0.0.1".into(),
            port,
            use_tls: false,
            topic: "rclone/alerts".into(),
            username: String::new(),
            password: String::new(),
            qos,
            retain: false,
            body_template: "{{title}}".into(),
            timeout_secs: 5,
            retry_count: 0,
        }
    }

    #[test]
    fn tls_options_build_without_a_process_crypto_provider() {
        let mut tls = action(1883, 0);
        tls.use_tls = true;
        build_mqtt_options(&tls);
    }

    fn context() -> TemplateContext {
        TemplateContext {
            title: "Copy Failed".into(),
            body: "boom".into(),
            severity: "high".into(),
            severity_code: 4,
            event_kind: "job".into(),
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
    async fn every_alert_is_delivered_on_a_connection_of_its_own() {
        for qos in [0, 1] {
            let (port, mut got) = broker().await;
            let action = action(port, qos);
            // The broker has closed the first connection when the second alert comes.
            for _ in 0..2 {
                dispatch(&action, &context()).await.unwrap();
            }
            let mut events = Vec::new();
            while events.len() < 6 {
                events.push(got.recv().await.unwrap());
            }
            assert_eq!(
                events,
                ["connect", "publish", "disconnect"].repeat(2),
                "QoS {qos}"
            );
        }
    }

    #[test]
    fn two_alerts_on_their_way_at_once_have_their_own_client_ids() {
        let action = action(1883, 0);
        assert_ne!(
            build_mqtt_options(&action).client_id(),
            build_mqtt_options(&action).client_id()
        );
    }
}
