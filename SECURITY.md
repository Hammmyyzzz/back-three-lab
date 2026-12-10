# Security

Back Three Lab is a static site on GitHub Pages. It has no accounts, no logins and no server of its own. Its data
is rebuilt by GitHub Actions.

## Reporting a problem

Please report security problems privately, not in a public issue:

- Use **Report a vulnerability** on the repository's [Security tab](../../security/advisories/new). Only the
  maintainer sees the report.
- If you cannot use that, open an issue titled "Security contact", with no details, and you will be given a private
  way to send them.

Say what you found and how to reproduce it. You should get a reply within a week. Please give a reasonable time
for a fix before making anything public.

## In scope

- The site: <https://hammmyyzzz.github.io/back-three-lab/>
- The code and workflows in this repository, including any secret they could expose (API keys are kept in GitHub
  Actions secrets and a local, gitignored `.env`, never in the code or the built site).

Wrong or missing football data is not a security problem; please open an ordinary issue for that.
