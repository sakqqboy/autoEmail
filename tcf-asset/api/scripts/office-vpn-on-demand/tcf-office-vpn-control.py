"""Serve one systemd-accepted local request, never an external TCP connection."""
import json
import socket
import struct
import subprocess


def allowed_action(raw):
    try:
        value = json.loads(raw)
        if not isinstance(value, dict) or set(value) != {'action'}:
            return None
        action = value['action']
        return action if action in ('ensure', 'disconnect') else None
    except (ValueError, TypeError):
        return None


def main():
    import pwd
    connection = socket.socket(fileno=0)
    connection.settimeout(3)
    try:
        _, uid, _ = struct.unpack('3i', connection.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
        if uid not in (0, pwd.getpwnam('tcf-connect').pw_uid):
            connection.sendall(b'UNAVAILABLE\n')
            return
        raw = b''
        while b'\n' not in raw and len(raw) < 128:
            part = connection.recv(128-len(raw))
            if not part:
                break
            raw += part
        action = allowed_action(raw) if raw.endswith(b'\n') and len(raw) < 128 else None
        if action is None:
            connection.sendall(b'UNAVAILABLE\n')
            return
        result = subprocess.run(['/usr/local/sbin/tcf-office-vpn-request', action],
                                capture_output=True, timeout=24, check=False)
        connection.sendall(b'OK\n' if result.returncode == 0 else b'UNAVAILABLE\n')
    except (OSError, KeyError, subprocess.TimeoutExpired):
        try:
            connection.sendall(b'UNAVAILABLE\n')
        except OSError:
            pass
    finally:
        connection.close()


if __name__ == '__main__':
    main()
