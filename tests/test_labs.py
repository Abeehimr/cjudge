from datetime import datetime, timedelta, timezone
import pytest
from cjudge.labs import LabError, phase, setup_open, submission_allowed
from cjudge.labs.binding import client_ip
from starlette.requests import Request


def test_time_boundaries_and_freeze():
    start = datetime(2026, 9, 30, tzinfo=timezone.utc)
    lab = {'starts_at': start, 'ends_at': start + timedelta(hours=2)}
    assert phase({'starts_at': None}, start) == 'Draft'
    assert phase(lab, start - timedelta(microseconds=1)) == 'Scheduled'
    assert phase(lab, start) == 'Running'
    assert phase(lab, lab['ends_at']) == 'Ended'
    with pytest.raises(LabError):
        setup_open(lab, start)
    submission_allowed(lab, {'frozen': False, 'cancelled': False}, start)
    with pytest.raises(LabError) as exc:
        submission_allowed(lab, {'frozen': True, 'cancelled': False}, start)
    assert exc.value.status == 423
    with pytest.raises(LabError, match='cancelled'):
        submission_allowed(lab, {'frozen': False, 'cancelled': True}, start)
    with pytest.raises(LabError):
        submission_allowed(lab, {'frozen': False, 'cancelled': False}, lab['ends_at'])


def test_forwarded_ip_is_trusted_only_from_proxy(monkeypatch):
    monkeypatch.setattr('socket.getaddrinfo', lambda *args, **kwargs: [(None, None, None, None, ('172.18.0.2', 0))])
    def request(peer, header):
        return Request({'type': 'http', 'client': (peer, 1234), 'headers': [(b'x-real-ip', header.encode())]})
    assert client_ip(request('192.0.2.1', '198.51.100.1')) == '192.0.2.1'
    assert client_ip(request('172.18.0.2', '198.51.100.1')) == '198.51.100.1'
    with pytest.raises(LabError) as exc:
        client_ip(request('172.18.0.2', 'invalid'))
    assert exc.value.status == 400


def test_removal_csv_is_bounded_and_uses_rolls_only():
    from cjudge.labs.roster import parse_removal_csv
    assert parse_removal_csv(b'\xef\xbb\xbfroll_number\r\n a \r\nB\r\n') == ['A', 'B']
    assert parse_removal_csv(b'roll_number,name\nA,Ignored\nB,\n') == ['A', 'B']
    for payload in (b'roll_number\nA\na\n', b'name,roll_number\nAda,A\n', b'roll_number\n',
                    b'roll_number,name\nA\n', b'roll_number\nA,extra\n', b'roll_number\nADMIN\n',
                    b'roll_number\n"unclosed\n', b'\xff', b'x' * (1024 * 1024 + 1)):
        with pytest.raises(ValueError):
            parse_removal_csv(payload)
    assert len(parse_removal_csv(('roll_number\n' + '\n'.join(str(i) for i in range(1000))).encode())) == 1000
    with pytest.raises(ValueError, match='1000'):
        parse_removal_csv(('roll_number\n' + '\n'.join(str(i) for i in range(1001))).encode())


def test_blocked_ips_normalization_and_denied_access(monkeypatch):
    from cjudge.labs import binding
    assert binding.normalize_blocked_ips(['192.0.2.1', '::ffff:192.0.2.1', '2001:0db8::1']) == [
        '192.0.2.1', '2001:db8::1']
    for invalid in ['192.0.2.0/24', 'bad', 'fe80::1%eth0']:
        with pytest.raises(LabError, match='individual IPv4'):
            binding.normalize_blocked_ips([invalid])
    monkeypatch.setattr(binding.labs, 'enrollment', lambda *args, **kwargs: {
        'binding_hash': 'bound', 'last_ip': '192.0.2.1'})
    for enter in (True, False):
        with pytest.raises(LabError, match='blocked from your IP') as exc:
            binding.access(None, {'id': 'lab', 'blocked_ips': ['192.0.2.1']},
                           'student', None, None, '192.0.2.1', enter=enter, readonly=not enter)
        assert exc.value.status == 403
