# V1 scoring from a PC

Deploy the backend, the WordModelJobs1802300000000 migration and frontend together. Route POST /v1/model-worker to the API over HTTPS, forwarding X-Model-Worker and excluding it from proxy logs. The PC only needs outbound access. Use a trusted machine because it receives subtitles, translations and dictionary candidates. The API retains control over the word IDs, 0.997 cutoff, review and publication.

In Admin → Models → Workers register one worker per PC and server. Run the following from the repository root with the existing V1 bundle. Replace the API origin. On first use, paste the one-time key at the hidden prompt. Use a different file per server and never commit it.

```bash
MODEL="$HOME/Documentos/nadeshiko-backups/own-model"
"$MODEL/.venv/bin/python" scripts/model-worker.py \
  --server https://api.example.org --model-dir "$MODEL" \
  --token-file "$HOME/.nadeshiko-production-key"
```

The private bundle contains predict_v1.py, model.py, the Python environment, tokenizer in base, shape310, names_v9 and data/{v1.pt,dict_exam.json,dict8.json}. Ensure character metadata in names_v9 uses the target catalog's media IDs. Use the same bundle across PCs. Only loopback addresses allow HTTP. Revoke a missing key from Workers. Stop with Ctrl+C. Add --once to exit when idle or after a completed job.

In Catalog pick a parsed title, then Analyze. Jobs tracks confirmed words in batches of 48. Pausing discards the in-flight batch. An interrupted batch can be reclaimed after five minutes, or immediately by the same PC. For a failed batch, check the PC log, fix the model environment and retry. Cancel and analyze again after subtitle changes.

Review opens the title's preview. Reject discards the preview. Approve publishes that exact release, then refreshes the search index. If the preview is stale, reject it and rerun analysis. If indexing fails, use Retry in Jobs to finish indexing without applying the predictions twice. Reviewed and personal cards are counted for inspection only. No review history is moved.
