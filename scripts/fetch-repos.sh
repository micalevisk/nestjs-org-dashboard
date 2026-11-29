#!/usr/bin/env bash
#
# Fetch every repository of a GitHub organization together with its number of
# open issues, open issues without a linked pull request, and open pull
# requests, and write the result to data/repos.json.
#
# "Linked" follows GitHub's own definition: a pull request shown in the issue's
# Development sidebar (closing keywords or a manual link), open or closed. This
# is the same relation the issue list renders as the pull-request icon.
#
# Issues opened by the bot accounts in EXCLUDED_ISSUE_AUTHORS are left out of
# the unlinked count.
#
# Usage: scripts/fetch-repos.sh [org]   (default org: nestjs)
#
# Requires: gh (authenticated), jq

set -euo pipefail

ORG="${1:-nestjs}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT_DIR="${SCRIPT_DIR}/../data"
OUT_FILE="${OUT_DIR}/repos.json"

# Repositories to leave out of the dashboard (matched by exact name).
EXCLUDED_REPOS=(
  axios
  azure-database
  azure-func-http
  azure-storage
  class-transformer
  class-validator
  enterprise.nestjs.com
  javascript-starter
  marketing-ui
  mau-recipes
  ng-universal
  observe
  sequelize
  newsletter.nestjs.com
)

# Issue authors to leave out of the unlinked-issue count (GraphQL login, which
# for a GitHub App is the name without the "[bot]" suffix).
EXCLUDED_ISSUE_AUTHORS=(
  renovate
)

die() {
  echo "error: $*" >&2
  exit 1
}

command -v gh >/dev/null 2>&1 || die "gh CLI not found. Install it from https://cli.github.com/"
command -v jq >/dev/null 2>&1 || die "jq not found. Install it with 'brew install jq' or your package manager."
gh auth status >/dev/null 2>&1 || die "gh is not authenticated. Run 'gh auth login' first."

read -r -d '' QUERY <<'GRAPHQL' || true
query($org: String!, $endCursor: String) {
  organization(login: $org) {
    repositories(first: 100, after: $endCursor, orderBy: {field: NAME, direction: ASC}) {
      pageInfo { hasNextPage endCursor }
      nodes {
        name
        url
        description
        isArchived
        isFork
        stargazerCount
        pushedAt
        issues(states: OPEN, first: 100) {
          totalCount
          nodes {
            author { login }
            closedByPullRequestsReferences(first: 1, includeClosedPrs: true) { totalCount }
          }
        }
        pullRequests(states: OPEN) { totalCount }
      }
    }
  }
}
GRAPHQL

# Follow-up query for repositories with more than 100 open issues, which the
# nested query above truncates. Paginates over the issues of a single repo.
read -r -d '' ISSUES_QUERY <<'GRAPHQL' || true
query($owner: String!, $name: String!, $endCursor: String) {
  repository(owner: $owner, name: $name) {
    issues(states: OPEN, first: 100, after: $endCursor) {
      pageInfo { hasNextPage endCursor }
      nodes {
        author { login }
        closedByPullRequestsReferences(first: 1, includeClosedPrs: true) { totalCount }
      }
    }
  }
}
GRAPHQL

# jq filter: number of issues in a list that have no linked pull request and
# were not opened by an excluded author. Needs --argjson excludedAuthors.
UNLINKED_COUNT='[
  .[]
  | select(.closedByPullRequestsReferences.totalCount == 0)
  | select((.author.login // "") as $login | $excludedAuthors | index($login) | not)
] | length'

mkdir -p "$OUT_DIR"
TMP_FILE="$(mktemp "${OUT_DIR}/repos.json.XXXXXX")"
TMP_FILE2="${TMP_FILE}.2"
trap 'rm -f "$TMP_FILE" "$TMP_FILE2"' EXIT

EXCLUDED_JSON="$(printf '%s\n' "${EXCLUDED_REPOS[@]}" | jq -R . | jq -s .)"
EXCLUDED_AUTHORS_JSON="$(printf '%s\n' "${EXCLUDED_ISSUE_AUTHORS[@]}" | jq -R . | jq -s .)"

echo "Fetching repositories of org '${ORG}'..." >&2

gh api graphql --paginate --slurp -f org="$ORG" -f query="$QUERY" \
  | jq --arg org "$ORG" --argjson excluded "$EXCLUDED_JSON" \
       --argjson excludedAuthors "$EXCLUDED_AUTHORS_JSON" "
      def unlinked_count: ${UNLINKED_COUNT};
      "'
      if any(.[]; .data.organization == null) then
        error("organization \"" + $org + "\" not found")
      else . end
      | {
          org: $org,
          generatedAt: (now | todate),
          repos: [
            .[].data.organization.repositories.nodes[]
            | select(.name as $name | $excluded | index($name) | not)
            | {
                name,
                url,
                description,
                isArchived,
                isFork,
                stars: .stargazerCount,
                pushedAt,
                openIssues: .issues.totalCount,
                openIssuesUnlinked: (.issues.nodes | unlinked_count),
                openPullRequests: .pullRequests.totalCount,
                issuesTruncated: (.issues.totalCount > (.issues.nodes | length))
              }
          ]
        }
    ' > "$TMP_FILE"

# Repositories with more than 100 open issues need a paginated per-repo pass.
jq -r '.repos[] | select(.issuesTruncated) | .name' "$TMP_FILE" | while IFS= read -r name; do
  echo "Repository '${name}' has more than 100 open issues, paginating..." >&2
  n="$(gh api graphql --paginate --slurp -f owner="$ORG" -f name="$name" -f query="$ISSUES_QUERY" \
    | jq --argjson excludedAuthors "$EXCLUDED_AUTHORS_JSON" \
         "[.[].data.repository.issues.nodes[]] | ${UNLINKED_COUNT}")"
  jq --arg name "$name" --argjson n "$n" \
    '(.repos[] | select(.name == $name) | .openIssuesUnlinked) = $n' "$TMP_FILE" > "$TMP_FILE2"
  mv "$TMP_FILE2" "$TMP_FILE"
done

jq 'del(.repos[].issuesTruncated)' "$TMP_FILE" > "$TMP_FILE2"
mv "$TMP_FILE2" "$OUT_FILE"
rm -f "$TMP_FILE"
trap - EXIT

COUNT="$(jq '.repos | length' "$OUT_FILE")"
echo "Wrote ${COUNT} repos to ${OUT_FILE#"${SCRIPT_DIR}/../"} (${#EXCLUDED_REPOS[@]} excluded by name)"
