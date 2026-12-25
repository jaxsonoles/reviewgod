# Security

## Report a problem in private

Please do not open an issue, a pull request or a discussion about a security problem: those are public.

Use GitHub's private vulnerability reporting instead: [report a vulnerability](https://github.com/jaxsonoles/reviewgod/security/advisories/new). You can also get there from the repository's **Security** tab. Only the maintainers can read what you write.

If the page is not available, open an issue that says only that you have a security problem to report. Leave out every detail. A maintainer will open a private channel.

Say what you found, how to make it happen and what someone could do with it. Do not include personal information about yourself or anyone else, and do not test on other people's devices or accounts.

## What counts

The game has no account and no server, and it keeps progress on the player's own device. These things matter most:

- a way to run code in the game through a link, a saved game or an imported file
- a way to read or change a player's progress from another site
- anything that sends a player's progress off their device without a tap from them
- the offline copy (service worker) serving something that is not ours
- a secret in the repository, in its history or in the published site
- a way for a pull request to misuse the GitHub Actions workflows

A bug in the code that a case shows is not a problem in this project. Those bugs are the point of the game, and the real projects fixed them long ago.

## Versions

Only the newest version, on the `master` branch, gets fixes.
