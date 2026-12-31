# Our word model on Modal

It decides which word is said when the subtitles write it in kana. It runs on a GPU of [Modal](https://modal.com) that is on only while it answers; nothing of it runs in our servers. Admin → Words is where titles are run and where what it finds is seen.

- `word_model.py` is what runs there. It keeps nothing, and receives only sentences of subtitles, the names of the characters and the words to choose from.
- `app/services/admin/modelReader.ts` asks it, title after title. It runs in the `jobs` role, and with the site in a computer. A PostgreSQL lock keeps it to one per database.
- The titles that were there before wait until an admin runs them. The ones that come later, and new episodes, are read by themselves ten minutes after their last sentence.
- What it is at least 99.7% sure of is put in place and sent to search. From 90% it is a doubt that changes nothing until an admin decides. What an admin decides stays. The limits are in `modelTitles.ts` and `modelReading.ts`.
- When it does not answer it is tried four more times and then the queue stops, so that nothing is spent for nothing. The page says so.

## Set it up

1. Put it on Modal, once and after each change (`MODEL_DIR` has `model.py`, `base/`, `shape310/config.json` and `data/v1.pt`; they are kept out of Git):

   ```sh
   MODEL_DIR=/path/to/own-model modal deploy modal/word_model.py
   ```

2. Set the most it can spend a month in Modal → Settings → Usage & Billing.
3. Make a key for each environment: `bash modal/save-keys.sh local`, `staging` or `prod`. Each has its own, so one can be deleted in Modal → Settings → Proxy Auth Tokens without touching the others. Blank keys read nothing, and the page says that Modal is not connected.

`requires_proxy_auth` makes Modal turn away whoever has no key before the GPU starts. The server only sends its key to `*.modal.run`.

To try it without the server: `modal run modal/word_model.py --questions in.json --found out.json`.

## A new version

What every version says is kept in `SegmentWordAnswer`, and every decision of an admin in `SegmentWordDecision`, with its sentence and what each version said of it. Nothing deletes either when the version in use changes.

1. `npm run media:said-lessons -- --for v2 --file lessons.jsonl` writes the decisions as lessons and marks them as taught to V2: they no longer count when Admin → Words → Versions says how much V2 agrees with the admins. Only what is decided after that does.
2. Read some titles with V2 and load its answers with `npm run media:said-words -- --media 1,64 --file words.jsonl --source v2`. Nothing in use changes. Each title gets a Compare tab with what V1 and V2 do not agree on.
3. To put it in use, set `VERSION` in `word_model.py` and `MODEL_VERSION` in `modelTitles.ts` to `v2` and deploy both. Then run the titles: the ones that V2 read already are changed at once, without asking it again. To go back, set both to `v1` again.
