//! Verify the accepted peer of the concrete connected socket before the Python
//! client receives it. A previous health check or the numeric port alone does
//! not establish which process accepted this connection.
use std::fs;
use std::io;
use std::net::{SocketAddr, TcpStream};
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
use std::path::PathBuf;
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt};

const MAX_CHILDREN: usize = 32; // socat's checked max-children=32
const MAX_FDS_PER_PROCESS: usize = 256;

pub(crate) struct ProxyPeer {
    pid: i32,
    leader: OwnedFd,
}

fn open_pid(pid: i32) -> io::Result<OwnedFd> {
    // SAFETY: pidfd_open takes a PID and zero flags and returns a new owned fd.
    let fd = unsafe { libc::syscall(libc::SYS_pidfd_open, pid, 0u32) };
    if fd < 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(unsafe { OwnedFd::from_raw_fd(fd as i32) })
}

impl ProxyPeer {
    pub(crate) async fn read<R: AsyncRead + Unpin>(
        pipe: &mut R,
        launcher: u32,
    ) -> io::Result<Self> {
        if pipe.read_u8().await? != b'P' {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let mut pid = 0i32;
        for _ in 0..=10 {
            let byte = pipe.read_u8().await?;
            if byte == b'\n' && pid > 1 {
                let leader = open_pid(pid)?;
                // The existing launcher creates the checked forwarding child
                // as its own session/group leader before writing this identity.
                if unsafe { libc::getsid(pid) } != pid || unsafe { libc::getpgid(pid) } != pid {
                    return Err(io::ErrorKind::InvalidData.into());
                }
                let identity = Self { pid, leader };
                if !descends_from(pid, launcher) || !identity.alive() {
                    return Err(io::ErrorKind::InvalidData.into());
                }
                return Ok(identity);
            }
            if !byte.is_ascii_digit() {
                break;
            }
            pid = pid
                .checked_mul(10)
                .and_then(|p| p.checked_add((byte - b'0') as i32))
                .ok_or(io::ErrorKind::InvalidData)?;
        }
        Err(io::ErrorKind::InvalidData.into())
    }

    #[cfg(test)]
    pub(super) fn for_process(pid: i32) -> Self {
        Self {
            pid,
            leader: open_pid(pid).unwrap(),
        }
    }

    fn alive(&self) -> bool {
        let mut fd = libc::pollfd {
            fd: self.leader.as_raw_fd(),
            events: libc::POLLIN,
            revents: 0,
        };
        // A pidfd becomes readable at exit and cannot name a recycled PID.
        unsafe { libc::poll(&mut fd, 1, 0) == 0 }
    }

    pub(super) async fn verifies(&self, connection: &TcpStream) -> io::Result<bool> {
        let local = connection.local_addr()?;
        let peer = connection.peer_addr()?;
        // TCP connect can complete before socat accepts/forks. A bounded
        // recheck allows that normal transition without disclosing any bytes.
        for _ in 0..20 {
            if !self.alive() {
                return Ok(false);
            }
            if owns_connection(self.pid, &self.leader, peer, local) {
                return Ok(self.alive());
            }
            let children = direct_children(self.pid)?;
            for child in children.split_ascii_whitespace().take(MAX_CHILDREN) {
                let Ok(pid) = child.parse::<i32>() else {
                    continue;
                };
                let Ok(handle) = open_pid(pid) else { continue };
                // A racing PID reuse outside the pinned leader's session
                // fails this check. Only the trusted socat launcher's own
                // forks can accept connections inside this process group.
                if unsafe { libc::getpgid(pid) } == self.pid
                    && unsafe { libc::getsid(pid) } == self.pid
                    && owns_connection(pid, &handle, peer, local)
                {
                    return Ok(self.alive());
                }
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        Ok(false)
    }
}

fn owns_connection(pid: i32, process: &OwnedFd, local: SocketAddr, peer: SocketAddr) -> bool {
    let root = PathBuf::from(format!("/proc/{pid}/fd"));
    let Ok(entries) = fs::read_dir(root) else {
        return false;
    };
    for entry in entries.take(MAX_FDS_PER_PROCESS).flatten() {
        let Ok(number) = entry.file_name().to_string_lossy().parse::<i32>() else {
            continue;
        };
        if !fs::read_link(entry.path())
            .is_ok_and(|path| path.as_os_str().as_encoded_bytes().starts_with(b"socket:["))
        {
            continue;
        }
        // Inspect addresses, never data. The pinned process fd binds the
        // duplicate to the process actually observed, independent of PID reuse.
        let raw =
            unsafe { libc::syscall(libc::SYS_pidfd_getfd, process.as_raw_fd(), number, 0u32) };
        if raw < 0 {
            continue;
        }
        let socket = TcpStream::from(unsafe { OwnedFd::from_raw_fd(raw as i32) });
        if socket.local_addr().ok() == Some(local) && socket.peer_addr().ok() == Some(peer) {
            return true;
        }
    }
    false
}

fn direct_children(parent: i32) -> io::Result<String> {
    match fs::read_to_string(format!("/proc/{parent}/task/{parent}/children")) {
        Ok(children) => Ok(children),
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            // Some Linux kernels omit CONFIG_PROC_CHILDREN. Only inspect
            // socket FDs of members of the pinned launcher's unique group.
            // Cap the process enumeration itself on these hosts as well.
            let mut children = Vec::new();
            for entry in fs::read_dir("/proc")?.take(1024).flatten() {
                let Ok(pid) = entry.file_name().to_string_lossy().parse::<i32>() else {
                    continue;
                };
                if pid != parent
                    && unsafe { libc::getpgid(pid) } == parent
                    && unsafe { libc::getsid(pid) } == parent
                {
                    children.push(pid.to_string());
                    if children.len() >= MAX_CHILDREN {
                        break;
                    }
                }
            }
            Ok(children.join(" "))
        }
        Err(e) => Err(e),
    }
}

fn descends_from(mut pid: i32, launcher: u32) -> bool {
    // The launcher's PID is that of the unreaped child Rust spawned. A newly
    // recycled session leader outside its tree cannot satisfy this ancestry.
    for _ in 0..32 {
        if pid <= 1 {
            break;
        }
        let Ok(status) = fs::read_to_string(format!("/proc/{pid}/status")) else {
            break;
        };
        let Some(parent) = status
            .lines()
            .find_map(|line| line.strip_prefix("PPid:"))
            .and_then(|p| p.trim().parse::<i32>().ok())
        else {
            break;
        };
        if u32::try_from(parent) == Ok(launcher) {
            return true;
        }
        pid = parent;
    }
    false
}
