# CI/CD for clasa1 — design

Date: 2026-12-08 · Status: draft, for approval · Scope: CI, image build, automated deploy to <app01>, rollback.
The Accesa SDLC rules (accelerator `acc-setup`, PR template, re-assessment against the maturity ladder) come
**after** this, as a separate step; this design only has to not get in their way.

## Intent

Today a change reaches production by hand: `npm test` on a laptop, `tar | ssh` to <app01>, `docker build` there,
`docker compose up` through the Dockhand stack, a manual rollback tag. Nothing stops an untested or unreviewed
commit from reaching `main`, and the deploy depends on remembering the steps (AGENTS.md "How to publish a change").

Goal for the hackathon: **every change goes PR → automatic checks → merge → automatic deploy to <app01>, with a
one-command rollback**, and the result can be shown live in GitHub. It also lifts the CI, TEST, QUAL, SUP and DEL
caps of the SDLC maturity ladder (see `clasa1-maturity-assessment-before.md`, all L0 today).

The user chose a **self-hosted GitHub runner in the home network** (visible in GitHub, live demo) over a pull
model, on the condition that it is **reversible**: it can be switched off or removed without breaking deploys.

## Goals

1. CI on every PR and every push to `main`: install, lint, format check, the whole test suite, Docker image build
   + container smoke test. All are required checks for merging.
2. Build the image **once** on GitHub, push it to GHCR tagged with the commit SHA; production runs exactly the
   image CI tested.
3. After a merge to `main`, a deploy job on the home runner deploys that SHA to <app01>: DB backup → new image →
   health check → automatic rollback if unhealthy.
4. Manual escape hatches with the same script: deploy any SHA, roll back to the previous image.
5. Reversible in layers (see "Reversibility").
6. Supply chain basics: Dependabot (npm, GitHub Actions, Docker), actions pinned to full SHAs, least-privilege
   workflow tokens.
7. A down-probe: a scheduled check of the public `/healthz` that fails loudly (GitHub e-mails on failure).
8. Production secrets (`SESSION_SECRET`, `config.json`) come from OpenBao at deploy time, with the current files
   on <app01> as automatic fallback (§4b).

## Non-goals

- A staging environment (DEL-1.2). One environment stays; noted as the next ladder step.
- Kubernetes, Terraform, a new hosting place. Hosting stays on <app01> (decision in AGENTS.md).
- Changing the app's behaviour or UI. The only code changes are formatting/lint fixes with no behaviour change.
- The accelerator / SDLC process setup (next step).

## Anti-goals (a failure even if it "works")

- **Opening any inbound port** to the home network, or putting an SSH key or VPN key for the home network into
  GitHub secrets.
- The runner being able to do more on <app01> than "deploy SHA x" or "roll back".
- Code from a pull request (especially from a fork) running on the home runner.
- A deploy that can lose data with no way back — any deploy may carry a schema migration (the v9 rename may
  already be in production: <app01> has `backup-0111b17/` and `backup-261f9ec/`; P1 checks `user_version`), and
  older code cannot read a newer schema.
- Editing the Dockhand-managed `compose.yaml` on <app01> (AGENTS.md pitfall 7).
- Breaking the existing manual deploy path before the new one is proven.

## Constraints

- <app01> = `<admin-user>@<app01>` (VM <vm-id> on Proxmox `<pve>`, Debian 12, Docker 29), `<admin-user>` is in `docker` and has
  passwordless sudo (so the runner must never use `<admin-user>`). The stack's compose file lives in the `dockhand_data`
  volume (`/var/lib/docker/volumes/dockhand_data/_data/stacks/clasa1`) and references image **`clasa1:2`**
  (P0 report; earlier docs said `clasa1:1`) — the deploy script retags whatever `PROD_TAG` names, default
  `clasa1:2`, so the compose file is still never edited. Data volume `clasa1_clasa1_data`; config bind-mounted
  read-only; `.env` (`root:root 0600`) and `config.json` (`root:root 0644`) stay root-owned — the deploy script
  writes them through a short-lived root container, keeping owner and mode. Note: membership in `docker` is
  root-equivalent, so the forced command on each key is the real boundary.
- Admin access: the user works from an Ubuntu VM on a Mac that reaches the homelab over NetBird; the `from=`
  value for that key is whatever source address <app01> sees (`echo $SSH_CLIENT` on <app01>).
- Addresses (P0 report): runner CT <runner-ct> `<runner-ip>/24`, OpenBao CT <bao-ct> `<bao-ip>/24`, storage `<storage>`,
  bridge `<bridge>`, gateway `<gateway>`, template `<debian-13-template>`. The Proxmox firewall is
  disabled cluster-wide; enabling it affects every guest, so the new LXCs use their own `nftables` rules instead.
- Health endpoint: `http://127.0.0.1:8099/healthz` → `{"ok":true,"app":"clasa1"}`; the image already has a
  Docker `HEALTHCHECK`.
- The test suite takes ~50 s (bcrypt cost 12). Node 22, `package-lock.json` committed, `npm ci` works.
- The home network already runs Proxmox containers (e.g. CT <proxy-ct> for Caddy).
- Solo developer: GitHub cannot require an approval from someone other than the author without a second person;
  the PR ruleset therefore requires PR + passing checks, and a second reviewer is added when a teammate exists.
- In this Claude Code session the Bash sandbox cannot start (managed policy); git/npm/gh/ssh commands are run by
  the user. Server-side setup (LXC, runner registration, authorized_keys) is done by the user from a runbook.

## Approaches considered

| | Approach | Trade-off | Picked? |
|---|---|---|---|
| 1 | **Self-hosted runner in the home network**, deploy job on it | Deploy visible in GitHub; needs a runner host and care so PR code never reaches it | **Yes** (hackathon, live demo) |
| 2 | GitHub-hosted runner joins NetBird/WireGuard, SSH to <app01> | Nothing at home, but a home-network VPN key + SSH key live in GitHub secrets | No |
| 3 | <app01> polls GHCR and deploys itself | Safest, nothing inbound, no GitHub creds beyond image pull; deploy not visible in GitHub | No (kept as the fallback shape: same deploy script) |
| 4 | One-command script run by hand | Simplest; nothing automatic | Kept as the manual escape hatch |

## Design

### Overview

```
PR / push ──► ci.yml (GitHub-hosted)
               lint · format · test · docker build · smoke test      ← required checks
push main ──► ci.yml job "docker" (GitHub-hosted) ── push ghcr.io/<owner>/clasa1:<sha>
          └─► job "deploy" (self-hosted, label clasa1-deploy, environment production)
                 ssh deploy@<app01>  "deploy <sha>"     (forced command, nothing else allowed)
                    <app01>: /opt/clasa1/bin/clasa1-deploy
                       pull → DB backup → tag → compose up → health → rollback on failure
schedule ─► uptime.yml (GitHub-hosted, every 15 min) curl public /healthz, fail = e-mail
```

### 1. CI workflow (`.github/workflows/ci.yml`)

- Triggers: `pull_request` (to `main`), `push` to `main`, `workflow_dispatch`.
- `permissions: contents: read` at top level; jobs widen only what they need.
- Job `check` (ubuntu-latest): checkout, setup-node 22 with npm cache, `npm ci`, `npm run lint`,
  `npm run format:check`, `npm test`.
- Job `docker` (ubuntu-latest, `permissions: {contents: read, packages: write}`): build the image once with the OCI
  labels (source, revision), run it with a throwaway `SESSION_SECRET` (≥32 chars, generated in the job) and a temp
  config copied from `config/config.example.json`, wait for `/healthz` to return `ok:true`, stop it. When the event
  is a push to `main`, log in to GHCR and push that same smoke-tested image as `ghcr.io/<owner>/clasa1:<full-sha>`
  and `:main`; check/PR runs never push.
- **Why the deploy is not protected by the workflow alone (builder-review finding):** a PR from a branch of the
  same repo runs the PR's own copy of the workflow files, so it could add a job targeting the self-hosted label
  without the `if`/`environment` guards; self-hosted runners cannot be bound to an environment, and binding a
  runner to a workflow ref needs an org runner group (paid). The design therefore does not rely on the workflow
  for safety. The layers are: only the owner can push branches; fork PR runs need approval; the runner key can
  only call `deploy`/`rollback`/`status`; and <app01> refuses SHAs that are not on `main` (provenance check, §4).
  Residual risk, accepted for the hackathon: a malicious job on the runner could trigger a redeploy or rollback
  of a `main` commit, nothing more.
- Job `deploy` (only on push to `main` or `workflow_dispatch` with a SHA input; `needs: [check, docker]`, and its `if` requires `needs.check.result == 'success'` plus docker success or a dispatch with a SHA):
  `runs-on: [self-hosted, clasa1-deploy]`, `environment: production`, `concurrency: production` (no parallel
  deploys, no cancel-in-progress). **No `actions/checkout`, no third-party actions**: the job is a single `run`
  step `ssh -i <key> deploy@<app01> "deploy ${{ github.sha }}"`, plus a final step printing the health result.
  The job is gated by `if: github.event_name != 'pull_request'` in addition to its triggers.
- All actions pinned to full commit SHAs (with the version in a comment); Dependabot keeps them current.
- The existing unmerged branch `feat/ci-gate` (a first `ci.yml`) is superseded by this; it is not merged.

### 2. Code quality (lint + format)

- ESLint (flat config, `@eslint/js` recommended, Node + browser globals for `public/`) and Prettier, as
  devDependencies; scripts `lint`, `format`, `format:check`.
- Prettier settings chosen to match the current style as closely as possible, so the reformat commit is small.
  The reformat is **its own commit**, listed in `.git-blame-ignore-revs`. Lint findings are fixed only when the
  fix cannot change behaviour; otherwise the rule is downgraded with a comment and a follow-up note.
- Full test suite must still pass after the reformat (200 tests).

### 3. Runner host (home network)

- A **dedicated unprivileged Proxmox LXC** (Debian 13, 1 vCPU, 1 GB RAM, 8 GB disk), nothing else on it.
  Not on <app01>, no Docker, no Docker socket.
- GitHub Actions runner installed as a systemd service under a non-root `runner` user, registered **to this
  repository only**, label `clasa1-deploy`. Outbound HTTPS only (it long-polls GitHub); no inbound ports.
- The LXC holds one secret: the private half of a dedicated **ed25519 deploy key** for <app01>, readable only by
  `runner`. The key is generated on the LXC and never leaves it (not in GitHub secrets). <app01>'s host key is
  pinned in the runner's `known_hosts`.
- Runner auto-update stays on.

### 4. <app01> side

- A dedicated user `deploy` (member of `docker`; no sudo, no shell login beyond the forced command). If creating
  a user is undesirable, the key goes on `<admin-user>` instead with the same restrictions (builder's choice, document it).
- `~deploy/.ssh/authorized_keys`: the runner's key with
  `command="/opt/clasa1/bin/clasa1-deploy-ssh",no-pty,no-port-forwarding,no-agent-forwarding,no-X11-forwarding,from="<runner LXC IP>"`.
- `/opt/clasa1/bin/clasa1-deploy-ssh` (wrapper): accepts only `SSH_ORIGINAL_COMMAND` matching
  `deploy <40-hex sha>`, `rollback`, or `status`; anything else exits non-zero and is logged.
- `/opt/clasa1/bin/clasa1-deploy` (the deploy script; source in the repo under `deploy/bin/`, installed by hand):
  1. `flock` a lock file (one deploy at a time).
  2. `docker pull ghcr.io/<owner>/clasa1:<sha>`; fail early if it does not exist.
  3. Record the current image ID and the DB's `PRAGMA user_version`.
  4. **Backup**: online SQLite backup through the running container (better-sqlite3 `.backup()`, WAL-safe) to
     `data/backups/pre-deploy-<shortsha>-<ts>.db`; abort the deploy if the backup fails. Keep the last 10.
  5. Tag the current `$PROD_TAG` (today `clasa1:2`) as `clasa1:previous` (and `clasa1:pre-<oldsha>` as today);
     tag the new image as `$PROD_TAG`. **The compose file is not changed** — it keeps pointing at `clasa1:2`.
  6. Recreate through the stack's compose exactly as AGENTS.md does today
     (`docker compose --env-file .env up -d --force-recreate` in `/app/data/stacks/clasa1` of `dockhand_data`).
  7. Wait up to 120 s for the container to be `healthy` **and** `/healthz` to return `ok:true`.
  8. On failure → automatic rollback (below), exit non-zero (the GitHub job goes red).
  9. Append one line to `/opt/clasa1/deploy.log` (time, old SHA, new SHA, result) and record the current and
     previous SHA in `/opt/clasa1/state/`.
- `rollback`: tag `clasa1:previous` as `clasa1:1`, recreate, health check. **If the DB `user_version` changed
  during the failed deploy, stop the container and restore the pre-deploy backup first** (copy over the DB,
  remove `-wal`/`-shm`), because older code cannot read a newer schema. Data written between deploy and rollback
  is lost in that case; the script says so and keeps the post-deploy DB as `…-rolledback-<ts>.db`.
- The script is idempotent: deploying the SHA that is already running only re-checks health.
- **Provenance check (builder-review call):** before pulling, the script checks that the SHA is on `main`
  (GitHub API `compare/<sha>...main` → `behind_by == 0` or `status` in `identical|behind`) and, after pulling,
  that the image's `org.opencontainers.image.revision` label equals the SHA. A SHA not on `main` is refused, so
  "deploy any SHA" means any SHA **of `main`** (old ones included, for manual roll-forward/back). This needs
  read access to the GitHub API from <app01> (anonymous if the repo is public, the same read-only token as GHCR if
  private).
- Registry access: if the GHCR package is private, <app01> logs in once with a token that can only read packages,
  stored root-only on <app01> (open question 1).

### 4b. Secrets in OpenBao (with file fallback)

User decision (2026-12-08): add OpenBao **for the hackathon demo, keeping the current files as fallback**.

Secrets in scope: `SESSION_SECRET` (today in the Dockhand stack's `.env`) and `config.json` (class code, teacher
first-login password, rates; today in `/opt/clasa1/config/`). The runner's deploy key stays a file on the runner
LXC (keeps the runner independent of OpenBao) — builder-review call.

**Principle: OpenBao is a deploy-time source, never a runtime dependency.** The app keeps reading the same
files it reads today; the deploy script refreshes those files from OpenBao. If OpenBao is down or sealed, the
last good files stay in place and the app still starts (power cut, reboot, Bao broken).

- **Host:** a dedicated unprivileged Proxmox LXC `openbao` (Debian 13, 1 vCPU, 1 GB RAM, 8 GB), separate from the
  runner LXC. OpenBao 2.x, single node, integrated (Raft) storage, TLS with a small internal CA (CA cert copied to
  <app01>). Listens on the LAN only; `nftables` inside the LXC allows `8200` only from <app01> and the admin
  machine's address as seen on the LAN (Proxmox firewall stays off, see Constraints).
- **Init/unseal:** Shamir, 3 shares, threshold 2, stored in the user's password manager (not on any server).
  Manual unseal after a reboot is accepted **because** the app does not need Bao to run. Root token used only
  for setup, then revoked; daily admin through a `userpass` admin user with an admin policy.
- **Data:** KV v2 mount `kv`, path `kv/clasa1/prod` with fields `session_secret` and `config_json` (the full
  `config.json` text). Version history gives the audit trail and rollback of a bad edit.
- **Access from <app01>:** AppRole `clasa1-deploy`, policy = `read` on `kv/data/clasa1/prod` only; `role_id` and
  `secret_id` in root/`deploy`-only files on <app01>; `secret_id_bound_cidrs` and `token_bound_cidrs` = <app01>'s IP;
  short token TTL (5 min). File audit device on, with logrotate.
- **Deploy script step (between backup and recreate, §4 step 5½):** if `SECRETS_SOURCE=openbao` (default once
  installed): log in with AppRole, read the secret, write `.env` (`SESSION_SECRET=…`) into the stack directory
  and `config.json` into `/opt/clasa1/config/` **atomically** (temp file + rename, same owner/permissions as
  today, readable by the container's `node` user for the config). Validate first: `session_secret` ≥ 32 chars,
  `config_json` parses. On any failure (unreachable, sealed, denied, invalid) → log `secrets: fallback (reason)`,
  keep the existing files, continue the deploy. `status` reports `secrets source: openbao|fallback` and the KV
  version in use. Secret values are never printed or logged.
- **Rotation:** change the value in Bao → run a deploy (or `deploy <current sha>`) → files refreshed, container
  recreated. Rotating `SESSION_SECRET` logs every user out once; the runbook says so.
- **Backups:** daily `bao operator raft snapshot save` to the backup target (NAS/PBS), keep 14; the LXC is also in
  PBS. Restore drill documented once (snapshot restore into a fresh LXC).
- **Seeding:** one-time, by the user: copy today's `SESSION_SECRET` and `config.json` into `kv/clasa1/prod`
  (same values → no logout at switch-over).
- **Reversible:** `SECRETS_SOURCE=file` in `/opt/clasa1/deploy.env` → the script skips Bao and uses the files
  exactly as today; removing the `openbao` LXC changes nothing else.
- Non-goals: dynamic secrets, PKI for the app, HA/auto-unseal, Bao on the runner. Anti-goal: the app (or a
  reboot of <app01>) failing because Bao is sealed or down.

### 5. Repository and GitHub settings (done by the user, commands provided)

- Ruleset on `main`: no force-push, no deletion, PR required, required checks `check` and `docker`, bypass list
  empty. Approvals: 0 now (solo), 1 when a teammate joins.
- Environment `production`: deployment branch `main` only; optional required reviewer (the user) to make each
  deploy a one-click approval — on by default for the demo, can be switched off.
- Actions settings: fork PR workflows require approval for all outside contributors; the self-hosted runner is
  available to this repository only.
- Secret scanning + push protection, Dependabot alerts + security updates (if available for the repo's plan).
- `.github/dependabot.yml` (npm weekly, github-actions weekly, docker monthly), `CODEOWNERS` (the user),
  `SECURITY.md` (how to report).

### 6. Uptime probe (`.github/workflows/uptime.yml`)

- `schedule: */15 * * * *` + `workflow_dispatch`, GitHub-hosted: `curl` the public
  `https://albinute.labflix.cfd/healthz` with retries; failure → the run fails → GitHub e-mails the user.
  Scheduled runs are best-effort (can be delayed); good enough for L1, not a pager.

### 7. Documentation

- AGENTS.md "How to publish a change" rewritten: the normal path (PR → merge → automatic deploy), manual deploy,
  rollback, how to switch the runner off. The old manual tar/build steps move to a "fallback" subsection.
- `deploy/README.md`: the runbook for the runner LXC, the <app01> user/key/wrapper/script install, and uninstall.

## Reversibility

Each level undoes the one before without touching the others:

| Level | How | Effect |
|---|---|---|
| 0. Undo one deploy | `ssh deploy@<app01> rollback` (or re-run deploy with the old SHA) | Previous image back, DB restored if the schema changed |
| 1. Pause automatic deploys | Disable the `deploy` job (repo variable `DEPLOY_ENABLED=false`, checked by the job) or disable the workflow | CI keeps running; deploy by hand: `ssh deploy@<app01> deploy <sha>` from the laptop with the user's key |
| 2. Remove the runner | Remove runner in GitHub settings, stop + delete the LXC, delete the key line from `authorized_keys` | Nothing at home talks to GitHub; manual deploy still works through the same script |
| 2b. Drop OpenBao | `SECRETS_SOURCE=file` in `/opt/clasa1/deploy.env`; delete the `openbao` LXC | Deploys use the files on <app01> as today |
| 3. Back to the old way | Remove `/opt/clasa1/bin/*` and the `deploy` user; images stay tagged `clasa1:2` | The original AGENTS.md tar/build/compose steps work unchanged (compose file never edited) |

## Rollout order

0. Pre-publication scan (open question 1), then make the repo public.
1. Lint/format + `ci.yml` checks only (no image, no deploy) on a branch → PR → green → merge. Ruleset on.
2. Image job to GHCR; verify pull from <app01> manually.
3. Install deploy script + wrapper on <app01>; run `deploy <sha>` **by hand** first (this is also the first v9
   migration in production — take the volume backup beforehand, as AGENTS.md says).
4. Runner LXC + deploy job; first automatic deploy of a trivial change; test `rollback`.
5. OpenBao LXC, seed the secrets, switch `SECRETS_SOURCE=openbao`; test the fallback (seal Bao → deploy still
   green with `secrets: fallback`).
6. Uptime probe, Dependabot, docs.

## Left to the builder

- Exact ESLint rules and Prettier options (minimise churn), action versions, job names beyond `check`/`docker`.
- Script language for the <app01> scripts (POSIX sh or bash), log format, backup retention count (≥10).
- Whether the smoke test also logs in once (nice to have).

- Network prerequisites, checked in the runbook's first step (builder-review call): runner LXC → `<app01-ip>:22`
  reachable; <app01> sshd accepts a new `deploy` user (`AllowUsers`/`AllowGroups`), otherwise the restricted key
  goes on `<admin-user>`; <app01> → `ghcr.io`, `pkg-containers.githubusercontent.com`, `api.github.com` reachable. The
  runner's IP goes into `from=`.
- `workflow_dispatch` deploy of an older SHA: skips the push step, so the existing GHCR image for that SHA is used (the `docker` job still builds and smoke-tests the checkout) — wiring
  left to the builder. The user's laptop gets its own restricted key line for manual deploys.

## Open questions (for the user)

0. **Update after P0 (2026-12-08): the repo is already public.** The "before going public" gate is now a
   "scan now" step: same scans; if a secret turns up, rotate it first, then scrub history (scrubbing alone does
   not un-publish). Questions 2 and 3 are answered by the P0 report (amd64 Proxmox host; CT <runner-ct>/113).
1. **Public repo — answered: the repo is private today, the user is willing to make it public.** On GitHub
   Free a private repo gets no enforced ruleset, environment protection or push protection, so the design
   assumes **public**, which gives all three for free and removes the GHCR/API token from <app01>.
   **Gate before flipping it (step 0 of the rollout):** scan the whole git history, not only the current tree:
   - secrets: `gitleaks detect` (or `trufflehog git file://.`) over all commits;
   - personal data: real children's or parents' names, phone numbers, real amounts — in docs, tests, fixtures,
     old `config` files (AGENTS.md: real data lives only in the production DB);
   - homelab details: AGENTS.md publishes `<admin-user>@<app01>`, internal IPs, Proxmox/Caddy layout, account
     names. Not secrets, but a map of the home network. Move them to a private note or keep generic.
   Anything found in history is removed with `git filter-repo` **before** going public (a later rewrite does
   not un-publish it). If the scan cannot be made clean, stay private and accept un-enforced settings for the
   hackathon.
2. **<app01> CPU architecture** (`uname -m`). Assumed `x86_64`; if arm64, CI must build arm64 (native module
   `better-sqlite3`) and the smoke test must run on that architecture.
3. **Proxmox room** for two LXCs (runner + OpenBao, 1 vCPU / 1 GB / 8 GB each), and which node/IP range —
   answered by the read-only discovery report.
