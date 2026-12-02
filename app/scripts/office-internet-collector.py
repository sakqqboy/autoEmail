#!/usr/bin/env python3
"""Office-origin HTTPS measurements; standard library, Python 3.8 or newer."""
import argparse
import concurrent.futures
import datetime
import ipaddress
import json
import os
from pathlib import Path
import signal
import socket
import ssl
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

USER_AGENT = 'TCFConnect-OfficeCollector/1.0'
PROBES = ('https://speed.cloudflare.com/__down?bytes=0',
          'https://www.msftconnecttest.com/connecttest.txt')
SPEED_URL = 'https://speed.cloudflare.com/__down?bytes=1000000'
SPEED_BYTES = 1000000


class ApiFailure(Exception):
    def __init__(self, status, next_sequence=None):
        super().__init__('Collector API HTTP ' + str(status))
        self.status = status
        self.next_sequence = next_sequence


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def opener():
    return urllib.request.build_opener(NoRedirect(), urllib.request.HTTPSHandler(context=ssl.create_default_context()))


def validate_api_url(value):
    url = urllib.parse.urlsplit(value)
    loopback = url.hostname in ('127.0.0.1', 'localhost', '::1')
    if not url.hostname or url.username or url.password or url.query or url.fragment:
        raise ValueError('Invalid collector API URL')
    if url.scheme != 'https' and not (url.scheme == 'http' and loopback):
        raise ValueError('The collector API requires HTTPS')
    return value.rstrip('/')


def office_address(expected):
    address = ipaddress.IPv4Address(expected)
    if not any(address in ipaddress.IPv4Network(net) for net in ('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16')):
        raise ValueError('A private office IPv4 address is required')
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.connect(('192.168.1.1', 9))  # Route lookup only; no packet is sent.
        actual = sock.getsockname()[0]
    finally:
        sock.close()
    if actual != expected:
        raise ValueError('This host is not the designated office measurement computer')
    return actual


def get_bytes(url, limit, timeout):
    request = urllib.request.Request(url, headers={'User-Agent': USER_AGENT, 'Cache-Control': 'no-cache'})
    start = time.perf_counter()
    with opener().open(request, timeout=timeout) as response:
        if response.status not in (200, 204):
            raise ValueError('Measurement endpoint rejected the request')
        body = response.read(limit + 1)
        if len(body) > limit:
            raise ValueError('Measurement response exceeded its bound')
    return body, (time.perf_counter() - start) * 1000


def connectivity():
    passed = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(get_bytes, url, 4096, 6) for url in PROBES]
        for future in futures:
            try:
                _, elapsed = future.result()
                if 0 <= elapsed <= 10000:
                    passed.append(elapsed)
            except Exception:
                pass
    return {'reachable': bool(passed), 'latencyMs': round(min(passed)) if passed else None, 'downloadMbps': None}


def speed_estimate():
    try:
        body, elapsed = get_bytes(SPEED_URL, SPEED_BYTES, 12)
        if len(body) == SPEED_BYTES and elapsed > 0:
            return round(len(body) * 8 / elapsed / 1000, 2)
    except Exception:
        pass
    return None


def write_private_json(path, value):
    path = Path(path)
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    temporary = path.with_name(path.name + '.tmp')
    fd = os.open(str(temporary), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, 'w') as stream:
        json.dump(value, stream, separators=(',', ':'))
    os.chmod(str(temporary), 0o600)
    os.replace(str(temporary), str(path))


def api_post(api, path, body, token=None):
    headers = {'User-Agent': USER_AGENT, 'Content-Type': 'application/json', 'Cache-Control': 'no-store'}
    if token:
        headers['Authorization'] = 'Bearer ' + token
    request = urllib.request.Request(validate_api_url(api) + path, data=json.dumps(body).encode(), headers=headers, method='POST')
    try:
        with opener().open(request, timeout=15) as response:
            raw = response.read(65537)
            if len(raw) > 65536:
                raise ValueError('Collector acknowledgement exceeded its bound')
            result = json.loads(raw)
            if result.get('success') is not True or not isinstance(result.get('data'), dict):
                raise ValueError('Invalid collector acknowledgement')
            return result['data']
    except urllib.error.HTTPError as error:
        next_sequence = None
        if error.code == 409:
            try:
                details = json.loads(error.read(65536)).get('error', {}).get('details', [])
                value = details.get('nextSequence') if isinstance(details, dict) else next(
                    (detail.get('message') for detail in details
                     if isinstance(detail, dict) and detail.get('field') == 'nextSequence'), None)
                # The API contract represents error details as {field,message} entries.
                # Accept the earlier object form too, but never recover to zero/NaN/bool.
                if not isinstance(value, bool) and str(value).isdigit():
                    parsed = int(value)
                    if 0 < parsed <= 9007199254740991:
                        next_sequence = parsed
            except Exception:
                pass
        raise ApiFailure(error.code, next_sequence)


def enroll(args):
    office_address(args.expected_ip)
    token_path = Path(args.token_file)
    enrollment_token = token_path.read_text().strip()
    result = api_post(args.api, '/network-monitor/collectors/enroll', {
        'enrollmentToken': enrollment_token, 'deviceIp': args.expected_ip, 'hostname': socket.gethostname()
    })
    if result.get('expectedIp') != args.expected_ip or not result.get('token'):
        raise ValueError('Unexpected collector enrollment identity')
    write_private_json(args.config, {
        'api': validate_api_url(args.api), 'expectedIp': args.expected_ip, 'collectorId': result['collectorId'],
        'token': result['token'], 'nextSequence': result.get('nextSequence', 1)
    })
    token_path.unlink()
    print(json.dumps({'enrolled': True, 'collectorId': result['collectorId'], 'expectedIp': result['expectedIp']}))


def next_sequence(path, initial=1):
    path = Path(path)
    previous = json.loads(path.read_text()).get('sequence', 0) if path.exists() else initial - 1
    value = max(initial, int(previous) + 1)
    write_private_json(path, {'sequence': value})  # Persist before an ambiguous network outcome.
    return value


def save_reading(path, samples, expected_ip, sample, now):
    stamp = now.isoformat(timespec='milliseconds').replace('+00:00', 'Z')
    cutoff = (now - datetime.timedelta(minutes=7)).isoformat(timespec='milliseconds').replace('+00:00', 'Z')
    samples[:] = [row for row in samples if cutoff <= row['at'] <= stamp][-99:]
    samples.append(dict(at=stamp, **sample))
    write_private_json(path, dict(ip=expected_ip, hostname=socket.gethostname(), samples=samples))


def publish(config, api, state_path, sample):
    sequence = next_sequence(state_path, config.get('nextSequence', 1))
    try:
        api_post(api, '/network-monitor/collectors/samples', {
            'sequence': sequence, 'deviceIp': config['expectedIp'], 'sample': sample
        }, config['token'])
    except ApiFailure as error:
        if isinstance(error.next_sequence, int) and error.next_sequence > 0:
            write_private_json(state_path, {'sequence': max(sequence, error.next_sequence - 1)})
        raise
    return sequence


def run(config_path):
    import fcntl  # The designated NAS/Linux collector has no Windows dependency.
    config_path = Path(config_path)
    config = json.loads(config_path.read_text())
    api = validate_api_url(config['api'])
    state_path = config_path.with_name('sequence.json')
    lock = open(str(config_path.with_name('collector.lock')), 'a')
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    stopped = threading.Event()
    for sig in (signal.SIGTERM, signal.SIGINT):
        signal.signal(sig, lambda *_: stopped.set())
    pool = concurrent.futures.ThreadPoolExecutor(max_workers=2)
    future = upload = None
    samples = []
    next_speed = next_upload = 0.0
    retry = 5
    try:
        while not stopped.is_set():
            start = time.monotonic()
            try:
                office_address(config['expectedIp'])
                if future is None and start >= next_speed:
                    future = pool.submit(speed_estimate)
                    next_speed = start + 60
                sample = connectivity()
                if future is not None and future.done():
                    speed = future.result()
                    future = None
                    if sample['reachable']:
                        sample['downloadMbps'] = speed
                save_reading(config_path.with_name('live-v1.json'), samples, config['expectedIp'], sample, datetime.datetime.now(datetime.timezone.utc))
                if upload is not None and upload.done():
                    try:
                        sequence = upload.result()
                        write_private_json(config_path.with_name('status.json'), {'ok': True, 'sequence': sequence})
                        retry = 5
                    except Exception as error:
                        write_private_json(config_path.with_name('status.json'), {'ok': False, 'error': type(error).__name__})
                        next_upload = start + retry
                        retry = min(60, retry * 2)
                    upload = None
                if upload is None and start >= next_upload:
                    upload = pool.submit(publish, config, api, state_path, dict(sample))
            except Exception as error:
                write_private_json(config_path.with_name('status.json'), {'ok': False, 'error': type(error).__name__})
            stopped.wait(max(0.2, 5 - (time.monotonic() - start)))
    finally:
        pool.shutdown(wait=False)
        lock.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--config', default='/var/lib/tcf-office-internet/collector.json')
    parser.add_argument('--expected-ip', default='192.168.1.253')
    parser.add_argument('--api')
    parser.add_argument('--token-file')
    parser.add_argument('--check', action='store_true')
    parser.add_argument('--enroll', action='store_true')
    args = parser.parse_args()
    if args.check:
        address = office_address(args.expected_ip)
        result = connectivity()
        if result['reachable']:
            result['downloadMbps'] = speed_estimate()
        print(json.dumps({'sourceIp': address, 'hostname': socket.gethostname(), 'sample': result}))
    elif args.enroll:
        if not args.api or not args.token_file:
            parser.error('--enroll requires --api and --token-file')
        enroll(args)
    else:
        run(args.config)


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print(json.dumps({'ok': False, 'error': type(error).__name__}))
        raise SystemExit(1)
