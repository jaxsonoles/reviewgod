# Checking someone else's case

You did not write these cases. Assume nothing in them is right until you have seen the evidence.

For each case, in this order:
1. **Play it blind.** Run `python build_cases.py --blind ../content/annotations/ID.json` from `tools/`. Do not open the annotation. Write down: approve or the line you would block on, why, and how sure you are. Then open the annotation.
2. **Fairness.** Could a student who knows basic Python get there from the diff and the prompt? Did you hit an `answer` or `near` line? If a smart reader would tap another line for a sound reason, that line belongs in `answer` or `near`. Is the difficulty honest?
3. **Spoilers.** Does the prompt, hint or id lean towards bug or clean? Prompts for bug cases and clean cases must be indistinguishable.
4. **Facts.** Check `happened`, `why`, `quote` and the diagnosis against the two commits, and the issue or pull request. Anything not supported by a source you read gets cut or corrected. Where you can, run the faulty logic as a small standalone Python snippet to prove the mechanism.
5. **Second bug.** Is there another real problem in the diff that a player could rightly block on? For a clean case, is it truly fine, and do later commits never fix those lines?
6. **Diagnosis options.** Exactly one is right, and the two wrong ones are really wrong.
7. **Writing.** Plain, short, kind, correct. No em dashes. Follows docs/CURATION.md.

Fix problems directly in the annotation, then run `--check`. If a case cannot be made fair and true, move it to `content/rejected/` with a `"rejected"` field saying why.

GitHub API quota is shared and limited. Prefer the cached helpers in `tools/gh.py`. Never clone.
