# Security policy

## Reporting a vulnerability

Please report vulnerabilities privately through **GitHub → Security → Report a vulnerability** on this repository. Do not open a public issue.

Include what you found, how to reproduce it, and the impact you expect. You get a first answer within 7 days.

## Scope

- The web app (`src/`, `web/`) and its Content-Security-Policy
- The data pipeline and GitHub Actions workflows (`scripts/`, `.github/`)
- Supply chain: npm dependencies and pinned actions

Out of scope: the accuracy of public orbital data, and CelesTrak itself.

## How this repo is hardened

- Static site, no backend, no cookies, no user accounts. Your location stays in your browser (`localStorage`, rounded to about 1 km) and is never sent anywhere.
- CI installs npm packages with `--ignore-scripts`: no install script of a dependency runs in the pipeline.
- Strict Content-Security-Policy: scripts only from this origin, network requests only to this origin.
- All data from outside (satellite names, IDs) is rendered as text, never as markup.
- Every GitHub Action is pinned to a full commit SHA. Dependabot keeps actions and npm packages current.
- Workflows run with least-privilege `permissions`. CodeQL scans JavaScript and workflows on every push.
