"""Private stdin/stdout protocol. Only the server queue process starts this script."""
import json
import os
import sys
from pathlib import Path

# V1 selects Torch threads from affinity during checkpoint loading.
if hasattr(os, "sched_getaffinity"):
    os.sched_setaffinity(0, {min(os.sched_getaffinity(0))})

sys.path.insert(0, str(Path(sys.argv[1]).resolve()))
import predict_v1 as model
from model import W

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


net = model.load()
model.torch.set_num_threads(1)
model.torch.set_num_interop_threads(1)
for line in sys.stdin:
    payload = json.loads(line)
    for word in payload["dictionary"]:
        W.setdefault(str(word["id"]), word)
    print(json.dumps(score(net, payload["items"], model), allow_nan=False), flush=True)
