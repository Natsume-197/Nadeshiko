"""Pull only V1 scoring batches. Credentials belong to one server and one PC."""
import argparse
import getpass
import json
import os
from pathlib import Path
import sys
import time
import traceback
from urllib import error, parse, request


class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def score(net, items, model):
    # batches sorts by length. Return scores in the server's original order.
    results = [None] * len(items)
    data = [(*model.build(q)[:3], i) for i, q in enumerate(items)]
    with model.torch.inference_mode():
        for batch in model.batches(data, 3072):
            for (_, at, _, i), scores in zip(batch, net(batch).softmax(1).tolist()):
                top = max(range(len(at)), key=scores.__getitem__)
                results[i] = [top, round(scores[top], 4)]
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--server', required=True)
    parser.add_argument('--model-dir', type=Path, default=Path.home() / 'Documentos/nadeshiko-backups/own-model')
    parser.add_argument('--token-file', type=Path, required=True)
    parser.add_argument('--once', action='store_true', help='Stop after one job or when idle')
    args = parser.parse_args()
    url = parse.urlsplit(args.server)
    if not url.hostname or url.username or url.path.strip('/') or url.query or url.fragment or not (
        url.scheme == 'https' or (url.scheme == 'http' and url.hostname in ('localhost', '127.0.0.1', '::1'))
    ):
        parser.error('Expected an HTTPS API origin or HTTP loopback')
    if not args.token_file.exists():
        token = getpass.getpass('Worker token: ').strip()
        with open(args.token_file, 'x', opener=lambda p, flags: os.open(p, flags, 0o600)) as out:
            out.write(token)
    if args.token_file.stat().st_mode & 0o077:
        parser.error('Worker token file must be private (chmod 600)')
    token = args.token_file.read_text().strip()
    opener = request.build_opener(NoRedirect())

    def send(action, **payload):
        req = request.Request(args.server.rstrip('/') + '/v1/model-worker',
                              data=json.dumps(dict(action=action, **payload)).encode(),
                              headers={'Content-Type': 'application/json', 'X-Model-Worker': token})
        with opener.open(req, timeout=90) as response:
            return json.load(response)

    sys.path.insert(0, str(args.model_dir.resolve()))
    net = None
    while True:
        try:
            batch = send('poll', version='v1')
            if batch.get('idle'):
                if args.once:
                    return
                time.sleep(8)
                continue
            ticket = batch['ticket']
            try:
                if batch['version'] != 'v1':
                    raise ValueError('Unsupported model')
                if net is None:
                    import predict_v1 as model
                    net = model.load()
                from model import W
                for word in batch.get('dictionary', []):
                    W.setdefault(str(word['id']), word)
                scores = score(net, batch['items'], model)
            except Exception:
                traceback.print_exc()
                send('fail', ticket=ticket)
                if args.once:
                    raise
                continue
            try:
                result = send('submit', ticket=ticket, scores=scores)
            except error.HTTPError as exc:
                if exc.code not in (401, 403):
                    send('fail', ticket=ticket)
                raise
            print('Job', batch['job'], result, flush=True)
            if args.once and (result.get('complete') or result.get('stale')):
                return
        except (OSError, ValueError) as exc:
            if args.once or isinstance(exc, error.HTTPError) and exc.code in (401, 403):
                raise
            print(exc, file=sys.stderr, flush=True)
            time.sleep(15)


if __name__ == '__main__':
    main()
