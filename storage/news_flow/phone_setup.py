"""Keep the existing LAN reader login separate from passwordless Android alerts."""
import json
import os
from pathlib import Path
import re
import secrets
from tempfile import NamedTemporaryFile

NTFY_SERVER = 'https://ntfy.sh'
_topic = re.compile(r'fyodor-news-[0-9a-f]{32}')


def write_file(path, contents):
    output = NamedTemporaryFile(mode='w', encoding='utf-8', dir=path.parent, delete=False)
    temporary = Path(output.name)
    try:
        with output:
            output.write(contents)
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


def hosted_topic(root):
    root.mkdir(parents=True, exist_ok=True)
    path = root / 'hosted-topic.txt'
    if path.exists():
        topic = path.read_text(encoding='utf-8').strip()
        if not _topic.fullmatch(topic):
            raise ValueError('Invalid hosted ntfy topic')
        return topic
    topic = 'fyodor-news-' + secrets.token_hex(16)
    write_file(path, topic + '\n')
    return topic


def prepare(root):
    root = Path(root).resolve()
    root.mkdir(parents=True, exist_ok=True)
    login = root / 'setup.json'
    if not login.exists():
        write_file(login, json.dumps({'reader_password': secrets.token_urlsafe(18)}))
    setup = json.loads(login.read_text(encoding='utf-8'))
    address = os.environ.get('FYODOR_PHONE_LAN_ADDRESS', '127.0.0.1')
    write_file(root / 'address.json', json.dumps({'reader': f'http://{address}:8005/news'}))
    return setup


def home_reader(root):
    try:
        address = json.loads((root / 'address.json').read_text(encoding='utf-8'))['reader']
        password = json.loads((root / 'setup.json').read_text(encoding='utf-8'))['reader_password']
    except (OSError, KeyError, ValueError):
        return None
    return {'url': address, 'password': password}
