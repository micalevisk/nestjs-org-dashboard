# nestjs-org-dashboard

A small static dashboard listing every repository of the [nestjs](https://github.com/nestjs)
GitHub organization with its number of **open issues without a linked pull request**
and **open pull requests**.

Issues and pull requests are counted separately. GitHub's REST `open_issues_count`
lumps both together, so this project queries the GraphQL API instead.

An issue counts as "linked" when a pull request appears in its Development
sidebar (via closing keywords or a manual link), whether that PR is open or
closed. This is the same relation GitHub's issue list renders as the
pull-request icon. Only open issues **without** such a link are shown, so the
number is the issues nobody has a PR for yet. The total open-issue count is
still stored in the data and shown in the cell tooltip.

Issues opened by bots are left out as well, since they are chores rather than
reports waiting for a fix. `renovate` and its "Dependency Dashboard" issue are
the case this covers; the list lives in the `EXCLUDED_ISSUE_AUTHORS` array of
`scripts/fetch-repos.sh`, mirrored by `EXCLUDED_ISSUE_AUTHORS` in `app.js` for
the issue-list links.

## Demo

![Dashboard listing nestjs repositories with their open issues without a linked pull request and open pull requests](assets/demo.png)

## Prerequisites

- [`gh`](https://cli.github.com/) authenticated (`gh auth login`)
- [`jq`](https://jqlang.github.io/jq/)
- Any static file server, e.g. Python's `http.server`

## Quick start

```sh
./scripts/dev.sh                 # fetch data, serve on :8080, open the browser
./scripts/dev.sh nestjs 8081     # same, custom org and port
```

Press Ctrl+C to stop the server. The steps below do the same thing by hand.

## Refresh the data

```sh
./scripts/fetch-repos.sh            # defaults to the nestjs org
./scripts/fetch-repos.sh some-org   # any other organization
```

This writes `data/repos.json`. The write is atomic: a failed run leaves the
previous file untouched. Repositories with more than 100 open issues trigger an
extra paginated query per repository so the linked-PR filter stays exact.

Repositories that should not appear on the dashboard are listed by name in the
`EXCLUDED_REPOS` array at the top of `scripts/fetch-repos.sh`. Edit that list to
add or remove entries.

## View the dashboard

The page fetches `data/repos.json` at runtime, and browsers block `fetch` on
`file://` URLs, so serve the folder over HTTP:

```sh
python3 -m http.server 8080
```

Then open <http://localhost:8080>.

Use the sort buttons to order the cards. Type in the filter box to narrow by repository
name. The issue count links to the repository's issue list filtered with
`-linked:pr -author:app/renovate`, and the PR count links to its pull requests
page.

## Deployment

The dashboard is published on GitHub Pages at
<https://micalevisk.github.io/nestjs-org-dashboard/>.

The `.github/workflows/pages.yml` workflow runs hourly, on every push to
`main`, and on demand. Each run executes `scripts/fetch-repos.sh` with the
workflow's `GITHUB_TOKEN`, commits the refreshed `data/repos.json` back to
`main`, and deploys the site files from the repository root to Pages.

The dashboard is a snapshot, never live: its counts reflect the last run, so
an issue closed since then still shows. GitHub also delays or drops scheduled
runs on public repositories, so the hourly cadence is a ceiling, not a
guarantee. The header states the snapshot's age and turns amber past 6 hours.

To refresh right away:

```sh
gh workflow run pages.yml
gh run watch
```

## Data shape

```json
{
  "org": "nestjs",
  "generatedAt": "2026-09-09T14:30:00Z",
  "repos": [
    {
      "name": "nest",
      "url": "https://github.com/nestjs/nest",
      "description": "A progressive Node.js framework ...",
      "isArchived": false,
      "isFork": false,
      "stars": 76622,
      "pushedAt": "2026-09-09T10:43:36Z",
      "openIssues": 17,
      "openIssuesUnlinked": 13,
      "openPullRequests": 52
    }
  ]
}
```

## Layout

```
index.html             page markup and styles
favicon.png            NestJS logo used as the page icon
app.js                 fetches the JSON, renders summary and sortable repo cards
assets/demo.png        screenshot shown in this README
scripts/fetch-repos.sh gh + jq script that produces data/repos.json
scripts/dev.sh         runs fetch-repos.sh, serves the folder, opens the browser
data/repos.json        generated data
.github/workflows/pages.yml  scheduled refresh and Pages deploy
```
