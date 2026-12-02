#!/usr/bin/python3
"""Root-owned forced SSH command: aggregate storage or VPN status only.

No command from SSH_ORIGINAL_COMMAND is executed. Do not print raw DSM responses:
status_load also contains private VPN settings.
"""
import glob
import json
import os
import socket
import stat
import subprocess
import sys


def read_storage():
    volumes, seen = [], set()
    for path in sorted(glob.glob('/volume[0-9]*')):
        if not os.path.basename(path)[6:].isdigit() or not os.path.ismount(path):
            continue
        device = os.stat(path).st_dev
        if device in seen:
            continue
        seen.add(device)
        stat = os.statvfs(path)
        total = stat.f_blocks * stat.f_frsize
        free = stat.f_bavail * stat.f_frsize
        volumes.append(dict(name=path, totalBytes=total, freeBytes=free, usedBytes=total-free))
    if not volumes:
        raise ValueError('No mounted storage')
    return dict(hostname=socket.gethostname(), volumes=volumes, vpn=None)


def read_vpn():
    result = subprocess.run(['/usr/syno/bin/synowebapi', '--exec',
                             'api=SYNO.VPNServer.Settings.Config', 'method=status_load', 'version=1'],
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=10, check=True)
    response = json.loads(result.stdout)
    if response.get('success') is not True:
        raise ValueError('VPN status unavailable')
    data = response['data']
    protocols, counts = [], []
    for key, label in [('l2tp', 'L2TP/IPsec'), ('openvpn', 'OpenVPN'), ('pptp', 'PPTP')]:
        value = data.get(key)
        if not isinstance(value, dict) or type(value.get('serv_enable')) is not bool or type(value.get('serv_run')) is not bool:
            raise ValueError('Incomplete VPN status')
        if value['serv_enable'] and value['serv_run']:
            protocols.append(label)
        count = value.get('con_count')
        counts.append(count if type(count) is int and count >= 0 else None)
    return dict(hostname=socket.gethostname(), volumes=[], vpn=dict(
        ready=data.get('pkg', {}).get('active') is True and bool(protocols),
        activeConnections=sum(counts) if all(value is not None for value in counts) else None,
        protocols=protocols))


if __name__ == '__main__':
    try:
        if sys.argv[1:] not in (['storage'], ['vpn']):
            raise ValueError('Fixed reader mode required')
        if sys.argv[1] == 'vpn' and os.environ.get('SSH_ORIGINAL_COMMAND') == 'tcf-internet-samples-v1':
            fd = os.open('/var/lib/tcf-office-internet/live-v1.json', os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
            with os.fdopen(fd) as stream:
                info = os.fstat(fd)
                if not stat.S_ISREG(info.st_mode) or info.st_size > 49152:
                    raise ValueError('Invalid snapshot')
                data = json.loads(stream.read(49153))
            if data.get('ip') != '192.168.1.253' or type(data.get('samples')) != list or len(data['samples']) > 100:
                raise ValueError('Invalid source')
            # Never relay arbitrary content or other collector files through the root reader.
            from datetime import datetime
            clean = []
            for row in data['samples']:
                when = datetime.fromisoformat(row['at'].replace('Z','+00:00'))
                if when.tzinfo is None or type(row['reachable']) is not bool: raise ValueError('Invalid sample')
                latency, speed = row['latencyMs'], row['downloadMbps']
                if latency is not None and not (type(latency) is int and 0 <= latency <= 10000): raise ValueError('Invalid latency')
                if speed is not None and not (type(speed) in (int,float) and 0 <= speed <= 100000): raise ValueError('Invalid speed')
                clean.append(dict(at=when.isoformat(), reachable=row['reachable'], latencyMs=latency, downloadMbps=speed))
            print(json.dumps(dict(ip='192.168.1.253',hostname=socket.gethostname(),samples=clean)))
        else:
            print(json.dumps(read_vpn() if sys.argv[1] == 'vpn' else read_storage()))
    except Exception:
        print('Server readings unavailable', file=sys.stderr)
        sys.exit(1)
