use std::{
    io::Write,
    net::{Ipv4Addr, TcpListener, TcpStream},
    time::Duration,
};

use super::{request, TestDirectory};
use crate::media_protocol::{http::read_request_with_timeout, MediaOwner};

#[test]
fn head_and_single_ranges_report_exact_lengths_and_media_headers() {
    let directory = TestDirectory::new("ranges");
    let path = directory.join("meeting.wav");
    std::fs::write(&path, b"0123456789").unwrap();
    let owner = MediaOwner::with_capacity_for_test(4);
    let admission = owner.admit(&path, 32 * 1024 * 1024).unwrap();

    let head = request(&admission.url, "HEAD", None);
    assert_eq!(head.status, 200);
    assert!(head.body.is_empty());
    assert!(head.headers.contains("Content-Length: 10"));
    assert!(head.headers.contains("Content-Type: audio/wav"));
    assert!(head.headers.contains("Accept-Ranges: bytes"));

    let middle = request(&admission.url, "GET", Some("bytes=2-5"));
    assert_eq!(middle.status, 206);
    assert_eq!(middle.body, b"2345");
    assert!(middle.headers.contains("Content-Range: bytes 2-5/10"));

    assert_eq!(
        request(&admission.url, "GET", Some("bytes=7-")).body,
        b"789"
    );
    assert_eq!(
        request(&admission.url, "GET", Some("bytes=-3")).body,
        b"789"
    );
}

#[test]
fn ogg_audio_suffixes_serve_original_bytes_with_the_ogg_media_type() {
    let directory = TestDirectory::new("ogg-playback");
    for (name, original) in [
        (
            "meeting.OGA",
            include_bytes!("../../../tests/fixtures/tone-44k-stereo.ogg").as_slice(),
        ),
        (
            "meeting.OpUs",
            include_bytes!("../../../tests/fixtures/tone-short-packets.opus").as_slice(),
        ),
    ] {
        let path = directory.join(name);
        std::fs::write(&path, original).unwrap();
        let owner = MediaOwner::with_capacity_for_test(1);
        let admission = owner.admit(&path, original.len() as u64).unwrap();
        let response = request(&admission.url, "GET", Some("bytes=0-31"));
        assert_eq!(response.status, 206);
        assert!(response.headers.contains("Content-Type: audio/ogg"));
        assert_eq!(response.body, original[..32]);
    }
}

#[test]
fn malformed_multi_range_and_eof_requests_fail_without_media_bytes() {
    let directory = TestDirectory::new("bad-ranges");
    let path = directory.join("meeting.webm");
    std::fs::write(&path, b"0123456789").unwrap();
    let owner = MediaOwner::with_capacity_for_test(4);
    let admission = owner.admit(&path, 32 * 1024 * 1024).unwrap();

    let malformed = request(&admission.url, "GET", Some("bytes=wat"));
    assert_eq!(malformed.status, 400);
    assert!(malformed.body.is_empty());

    let multiple = request(&admission.url, "GET", Some("bytes=0-1,4-5"));
    assert_eq!(multiple.status, 416);
    assert!(multiple.body.is_empty());

    let eof = request(&admission.url, "GET", Some("bytes=10-"));
    assert_eq!(eof.status, 416);
    assert!(eof.headers.contains("Content-Range: bytes */10"));
    assert!(eof.body.is_empty());
}

#[test]
fn request_headers_have_an_absolute_deadline_across_fragmented_reads() {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    let authority = listener.local_addr().unwrap().to_string();
    let mut client = TcpStream::connect(&authority).unwrap();
    let (mut server, _) = listener.accept().unwrap();
    let writer = std::thread::spawn(move || {
        for byte in b"GET /media/slow" {
            if client.write_all(std::slice::from_ref(byte)).is_err() {
                break;
            }
            std::thread::sleep(Duration::from_millis(15));
        }
    });

    let status =
        read_request_with_timeout(&mut server, &authority, Duration::from_millis(40)).unwrap_err();

    assert_eq!(status, 408);
    drop(server);
    writer.join().unwrap();
}

#[test]
fn accepted_nonblocking_socket_delivers_the_full_range_to_a_delayed_reader() {
    let directory = TestDirectory::new("slow-media-reader");
    let path = directory.join("recording.wav");
    let media = include_bytes!("../../../../../server/tests/fixtures/asr/2086-149220-0033.wav");
    std::fs::write(&path, media).unwrap();
    let owner = MediaOwner::new();
    let admission = owner.admit(&path, 0).unwrap();
    let (_, resource) = admission
        .url
        .strip_prefix("http://")
        .unwrap()
        .split_once('/')
        .unwrap();

    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    let address = listener.local_addr().unwrap();
    let socket = socket2::Socket::new(socket2::Domain::IPV4, socket2::Type::STREAM, None).unwrap();
    socket.set_recv_buffer_size(8 * 1024).unwrap();
    socket.connect(&address.into()).unwrap();
    let mut client: TcpStream = socket.into();
    client
        .set_read_timeout(Some(Duration::from_secs(3)))
        .unwrap();
    let (server, _) = listener.accept().unwrap();
    server.set_nonblocking(true).unwrap();
    socket2::SockRef::from(&server)
        .set_send_buffer_size(8 * 1024)
        .unwrap();
    write!(client, "GET /{resource} HTTP/1.1\r\nHost: {address}\r\nRange: bytes=3-\r\nConnection: close\r\n\r\n").unwrap();

    std::thread::scope(|scope| {
        scope.spawn(|| {
            super::super::server::handle_connection(server, &owner.inner, &address.to_string())
        });
        assert_eq!(client.peek(&mut [0]).unwrap(), 1);
        // Leave the response unread long enough for the bounded socket buffers to fill.
        std::thread::sleep(Duration::from_millis(100));
        let response = super::read_response(client);
        assert_eq!(response.status, 206);
        assert_eq!(response.body.len(), media.len() - 3);
        assert!(response.body == media[3..]);
    });
}
