# Rubrics

Each probe prints one JSON object: `score` is 0–10, `items` lists the points, and `regressions` lists regression items that failed. A patch that does not apply scores 0. An empty patch scores the base tree.

## Sentence quality

Base `8ee11bcb64654b32347e71daddbea07d00373d1b`. Probe: `eval/agent-text/probe-sentence-quality.sh`.

| item | points | regression |
| --- | ---: | --- |
| Three or more sentence-end runs are marginal. `大丈夫なわけあるか! 海人! おう! 朔!? 旦那!` | 3 | no |
| Two runs, including `!?` and `!!`, stay good. `大丈夫なわけあるか!? おう 旦那!!` | 2 | no |
| `えっ! 本当? 大丈夫だよ。` is marginal | 2 | no |
| `えっ 本当? 大丈夫だよ。` stays good | 1 | no |
| `猫がいつも魔法を使う` stays good, `猫が魔法使う、` stays a fragment, `せせせせ... 先生！ 待って` stays marginal, `先生これ` stays marginal | 2 | yes |

## Episode numbers

Base `36703fef17aa1cefe21225bdf3f6fb9a6a7ae966`. Probe: `eval/agent-text/probe-episode-count.sh`.

| item | points | regression |
| --- | ---: | --- |
| Episode 15 with `episodeCount` 14 renders when `episodeHits` contains 15 and sentence results are empty | 3 | no |
| Episode 15 renders when `episodeHits` is empty and sentence results are non-empty | 3 | no |
| Episode 15 with neither hits nor sentence results is 404 | 2 | yes |
| A negative episode is 404 | 1 | yes |
| Episode 2 with `episodeCount` 14 still renders | 1 | yes |
