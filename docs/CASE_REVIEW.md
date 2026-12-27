# Checking someone else's case

A case is reviewed by someone who did not write it. Assume nothing in it is right until you have seen the evidence.

Do not read the annotation, the issue that proposed the case or the discussion on the pull request before step 1: they give the answer away. [CONTRIBUTING.md](../CONTRIBUTING.md#the-blind-review) shows how to get only the case file from a pull request, so that you never run a contributor's code. Run the commands from the root of the repository.

For each case, in this order:
1. **Play it blind.** Run `python tools/build_cases.py --blind content/annotations/ID.json`. Do not open the annotation. Write down: approve or the line you would block on, why, and how sure you are. Then open the annotation.
2. **Fairness.** Could a student who knows basic Python get there from the diff and the prompt? Did you hit an `answer` or `near` line? If a smart reader would tap another line for a sound reason, that line belongs in `answer` or `near`. Is the difficulty honest?
3. **Spoilers.** Does the prompt, hint or id lean towards bug or clean? Prompts for bug cases and clean cases must be indistinguishable.
4. **Facts.** Check `happened`, `why`, `quote` and the diagnosis against the two commits, and the issue or pull request. Anything not supported by a source you read gets cut or corrected. Where you can, run the faulty logic as a small standalone Python snippet to prove the mechanism.
5. **Second bug.** Is there another real problem in the diff that a player could rightly block on? For a clean case, is it truly fine, and do later commits never fix those lines? Run `python tools/build_cases.py --later-fixes content/annotations/ID.json` and read each commit it lists. Where it could not follow the lines of the case it says so: look for yourself then. A line around the change that was written anew since is watched only at the place where it was. An empty list proves nothing: a fix can have a title that does not say so, or be in another file. The 16 clean cases in the game were last read this way on 27 December 2026. What was found is in [#263](https://github.com/jaxsonoles/reviewgod/issues/263). For those cases, read every commit on the list that #263 does not name. Do not go by the date alone: the list shows when a commit was made, and one made before that day can have been merged after it.
6. **Diagnosis options.** Exactly one is right, and the two wrong ones are really wrong.
7. **Writing.** Plain, short, kind, correct. No em dashes. Follows [CURATION.md](CURATION.md).

Suggest fixes in the pull request. Try them in your own copy of the file first, with `python tools/build_cases.py --check content/annotations/ID.json`. If a case cannot be made fair and true, move it to `content/rejected/` with a `"rejected"` field saying why, so nobody spends time on it again.

When you are done, sign off in the pull request: say what you answered in step 1 and what you checked.

The tools keep every answer from GitHub in `tools/.cache/`, so checking a case again does not use up your GitHub API limit.
