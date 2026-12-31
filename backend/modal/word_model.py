"""The model that decides which word is said, on a GPU of Modal. Only the server of Nadeshiko asks it (`README.md`).

It keeps nothing: each request brings the sentences and the words to choose from, and no request says whose they are."""

import os
from pathlib import Path

import modal

VERSION = "v1"
"""Which one it is. The server refuses the answers of another."""

FILES = Path(os.environ.get("MODEL_DIR", "/opt/model"))
HOME = "/model/"

image = (
    modal.Image.debian_slim(python_version="3.13")
    .pip_install("torch==2.16.0", "transformers==5.27.1", "safetensors", "numpy", "fastapi")
    # The server sends the names of each title and what the dictionary says, so none come with the model.
    .run_commands(
        f"mkdir -p {HOME}data {HOME}names",
        f"echo '{{}}' | tee {HOME}data/dict_exam.json {HOME}data/dict.json > {HOME}names/chars.json",
        f"echo '[]' > {HOME}names/names.json",
    )
    .env({"OWN": HOME, "JEV": f"{HOME}names/", "LESSONS": "", "PYTHONPATH": HOME, "TOKENIZERS_PARALLELISM": "false"})
)
if modal.is_local():
    for name in ("config.json", "tokenizer.json", "tokenizer_config.json", "special_tokens_map.json"):
        image = image.add_local_file(FILES / "base" / name, f"{HOME}base/{name}", copy=True)
    image = (
        image.add_local_file(FILES / "shape310/config.json", f"{HOME}shape/config.json", copy=True)
        .add_local_file(FILES / f"data/{VERSION}.pt", f"{HOME}weights.pt", copy=True)
        .add_local_file(FILES / "model.py", f"{HOME}model.py", copy=True)
    )

app = modal.App("nadeshiko-word-model", image=image)


# Two kinds of GPU, for there are times without a free one of the cheaper.
# One at a time, and off soon after the last request: what it can spend in an hour is one GPU.
@app.cls(gpu=["L4", "A10"], cpu=2, memory=8192, max_containers=1, scaledown_window=30, timeout=900, retries=0)
class Reader:
    @modal.enter()
    def load(self):
        import torch
        from model import Picker
        from torch import nn
        from transformers import ModernBertConfig, ModernBertModel

        # Twice as fast, and what it answers is the same to the third decimal.
        torch.set_float32_matmul_precision("high")
        config = ModernBertConfig.from_pretrained(f"{HOME}shape")
        config._attn_implementation = "sdpa"
        net = Picker.__new__(Picker)
        nn.Module.__init__(net)
        net.b = ModernBertModel(config)
        size = config.hidden_size
        net.h = nn.Sequential(nn.Linear(size, size), nn.GELU(), nn.Linear(size, 1))
        net.load_state_dict(torch.load(f"{HOME}weights.pt", map_location="cpu", weights_only=True))
        self.net = net.eval().cuda()

    @modal.method()
    def answers(self, body: dict) -> dict:
        """The place of the first choice for each question, after its options "a name" and "no word", and how sure it is."""
        import model
        import torch

        for word in body["dictionary"]:
            model.W[str(word["id"])] = word
        model.cache.clear()
        found = [None] * len(body["items"])
        asked = [(*model.build(item)[:2], at) for at, item in enumerate(body["items"])]
        with torch.inference_mode():
            # By length, so that little of a batch is filling. In the order that they came again at the end.
            for batch in model.batches(asked, 24_576):
                for (_, places, at), scores in zip(batch, self.net(batch).softmax(1).tolist()):
                    best = max(range(len(places)), key=scores.__getitem__)
                    found[at] = [best, round(scores[best], 4)]
        return {"version": VERSION, "answers": found}

    @modal.fastapi_endpoint(method="POST", requires_proxy_auth=True)
    def read(self, body: dict) -> dict:
        return self.answers.local(body)


@app.local_entrypoint()
def check(questions: str, found: str):
    """Asks it without the server: `modal run modal/word_model.py --questions in.json --found out.json`."""
    import json
    import time

    body = json.loads(Path(questions).read_text())
    seconds = []
    for _ in range(2):
        start = time.time()
        said = Reader().answers.remote(body)
        seconds.append(round(time.time() - start, 1))
    Path(found).write_text(json.dumps(said))
    print(len(body["items"]), "questions in", seconds, "seconds, the first one with the start")
