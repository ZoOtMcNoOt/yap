use std::io;
use std::mem;
use std::net::{Shutdown, TcpStream};
use std::os::fd::{AsRawFd, RawFd};
use std::ptr;

use tokio::io::Interest;
use tokio::net::UnixStream;

// The duplicate retained by the supervisor fences even an already transferred
// client descriptor when the grant or provider generation ends.
pub(super) struct GrantedStream(pub TcpStream);
impl Drop for GrantedStream {
    fn drop(&mut self) {
        let _ = self.0.shutdown(Shutdown::Both);
    }
}

pub(super) async fn send_connected(
    channel: &UnixStream,
    provider: &TcpStream,
    reply: &[u8],
) -> io::Result<()> {
    loop {
        channel.writable().await?;
        match channel.try_io(Interest::WRITABLE, || {
            send_right(channel.as_raw_fd(), provider.as_raw_fd(), reply)
        }) {
            Ok(0) => return Err(io::ErrorKind::WriteZero.into()),
            Ok(mut sent) => {
                // Ancillary data was transferred with the first byte only.
                while sent < reply.len() {
                    channel.writable().await?;
                    match channel.try_write(&reply[sent..]) {
                        Ok(0) => return Err(io::ErrorKind::WriteZero.into()),
                        Ok(n) => sent += n,
                        Err(e) if e.kind() == io::ErrorKind::WouldBlock => continue,
                        Err(e) => return Err(e),
                    }
                }
                return Ok(());
            }
            Err(e) if e.kind() == io::ErrorKind::WouldBlock => continue,
            Err(e) => return Err(e),
        }
    }
}

fn send_right(channel: RawFd, provider: RawFd, reply: &[u8]) -> io::Result<usize> {
    // POSIX CMSG macros require aligned, zeroed ancillary storage. Exactly
    // one descriptor fits in the declared control length, irrespective of
    // the size of the backing machine-word array.
    let mut control = [0_usize; 8];
    let mut iov = libc::iovec {
        iov_base: reply.as_ptr().cast_mut().cast(),
        iov_len: reply.len(),
    };
    // SAFETY: the iovec, aligned control buffer, and both owned descriptors
    // remain live for this single call. sendmsg reads and does not mutate reply.
    unsafe {
        let needed = libc::CMSG_SPACE(mem::size_of::<RawFd>() as _) as usize;
        assert!(needed <= mem::size_of_val(&control));
        let mut msg: libc::msghdr = mem::zeroed();
        msg.msg_iov = &mut iov;
        msg.msg_iovlen = 1;
        msg.msg_control = control.as_mut_ptr().cast();
        msg.msg_controllen = needed as _;
        let header = libc::CMSG_FIRSTHDR(&msg);
        (*header).cmsg_level = libc::SOL_SOCKET;
        (*header).cmsg_type = libc::SCM_RIGHTS;
        (*header).cmsg_len = libc::CMSG_LEN(mem::size_of::<RawFd>() as _) as _;
        ptr::write_unaligned(libc::CMSG_DATA(header).cast::<RawFd>(), provider);
        let result = libc::sendmsg(channel, &msg, 0);
        if result < 0 {
            Err(io::Error::last_os_error())
        } else {
            Ok(result as usize)
        }
    }
}
