//! The other end of a test that talks to rclone: reads a request and answers it.

use serde_json::Value;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

/// The path and the JSON body (null without one) of a request; None when it was not sent whole.
pub(crate) async fn read_request(stream: &mut TcpStream) -> Option<(String, Value)> {
    let mut request = Vec::new();
    let body_start = loop {
        if stream.read_buf(&mut request).await.ok()? == 0 {
            return None;
        }
        if let Some(end) = request.windows(4).position(|bytes| bytes == b"\r\n\r\n") {
            break end + 4;
        }
    };
    let headers = String::from_utf8_lossy(&request[..body_start]).into_owned();
    let length: usize = headers
        .lines()
        .filter_map(|line| line.split_once(':'))
        .find(|(name, _)| name.eq_ignore_ascii_case("content-length"))
        .map_or(0, |(_, value)| value.trim().parse().unwrap());
    while request.len() < body_start + length {
        if stream.read_buf(&mut request).await.ok()? == 0 {
            return None;
        }
    }
    let mut request_line = headers.split_whitespace();
    assert_eq!(request_line.next(), Some("POST"));
    let path = request_line.next().unwrap().to_owned();
    let body = match length {
        0 => Value::Null,
        _ => serde_json::from_slice(&request[body_start..]).unwrap(),
    };
    Some((path, body))
}

pub(crate) async fn respond(stream: &mut TcpStream, status: u16, body: Value) {
    let body = body.to_string();
    let response = format!(
        "HTTP/1.1 {status} Test\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    stream.write_all(response.as_bytes()).await.unwrap();
}
