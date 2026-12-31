# Local V1 analysis

Run one analysis process per database, separate from the HTTP application. Apply LocalModel1802500000000 first. Admin → Models → Jobs handles pause, retry, cancel and per-title review. The process only prepares previews. It has no HTTP listener. A PostgreSQL session lock prevents a second instance from claiming work. On restart the process continues from the last confirmed batch. Stopping analysis leaves Jobs available and displays a warning.

## Release host

Use a private, trusted, read-only V1 directory accessible to the container user. It must contain predict_v1.py, model.py, base/ (tokenizer), shape310/config.json, names_v9/{chars,names}.json and data/{v1.pt,dict_exam.json,dict8.json}. Character metadata must match the database's media IDs. Keep these files and secrets outside Git. The Python subprocess reads inputs from stdin and receives no application credentials.

After deploying the backend and migrations, run this on the same host from backend/docker. Set BACKEND_IMAGE to the exact deployed image including its tag, MODEL_ENV_FILE to an absolute private environment file for that database and MODEL_BUNDLE to the absolute model directory. Use the correct DB address from inside a container. Use different Compose project names for staging and production.

```sh
docker compose -p nadeshiko-model-prod -f model.compose.yml up --build -d
docker compose -p nadeshiko-model-prod -f model.compose.yml logs --tail 30
```

Rebuild with the matching backend tag on upgrades. No ports are published. The independent container is capped at 0.75 CPU and 4 GiB. Check host free memory before enabling it. For low-memory hosts, stop this service during peak traffic. On Linux, the loop yields between batches while the 10-second full memory stall average reaches 5% and resumes as pressure falls. Sharing a database and physical machine can still affect latency.

## Local development

The user unit model-server.service uses the local repository layout. Adjust WorkingDirectory, ExecStart and MODEL_DIR for a different installation. The trusted model directory also needs .venv/bin/python with the CPU PyTorch and Transformers dependencies. Install under ~/.config/systemd/user/, run systemctl --user daemon-reload and systemctl --user enable --now model-server.service. Read logs with journalctl --user -u model-server.service. Stop with systemctl --user disable --now model-server.service.
