# How it was measured

`eval/history.ts` runs over a project's past commits. It only reads history and never runs the project's code.

1. Find commits that fix something, from their message.
2. For each line a fix changed, use `git blame` to find the commit that last wrote it, and take the most common one.
3. Review that earlier commit with Miwake.
4. Record where the function that later needed fixing appeared in the review.

Earlier commits of more than 2,000 lines were left out, because they mostly move code they didn't write.

## Results, December 2026

| | Fixes | Decide | Changed values only | New code | Not pointed at |
|---|---|---|---|---|---|
| Documenso | 45 | 12 | 10 | 17 | 6 |
| Formbricks | 22 | 7 | 3 | 10 | 2 |
| Papermark | 18 | 8 | 4 | 5 | 1 |
| **Total** | **85** | **27** | **17** | **32** | **9** |

Functions with a decision held 15% of the changed code lines. Adding functions with a changed value brought it to 25%.

## Read these with care

- "Pointed at" means the right function was shown. It doesn't mean a reviewer would have spotted the bug.
- Blame often picks the wrong origin, and some fixes aren't bugs that a review could have caught.
- All three projects were looked at while tuning the tool. No untouched project has been used to confirm the numbers.
- Each run is limited by time, so the commits covered differ a little between runs.
- It hasn't been compared with an AI reviewer or with other tools.

## Run it yourself

```sh
git clone --depth 700 https://github.com/formbricks/formbricks /tmp/formbricks
node eval/history.ts /tmp/formbricks 0 1 60 /tmp/result.json   # repository, part, parts, seconds, output
```
