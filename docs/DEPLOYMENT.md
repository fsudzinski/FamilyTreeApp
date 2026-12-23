# Deploying to the Oracle Cloud VM

This guide runs the app on the Oracle Cloud VM (Oracle Linux, ARM) that already hosts the Facts App behind Caddy. The result:

```
Internet ──HTTPS──► Caddy (system service, ports 80/443)
                      ├── yourname.duckdns.org            ──► 127.0.0.1:8000  (Facts App)
                      └── familytree-yourname.duckdns.org ──► 127.0.0.1:8081  (this app, Docker)
                            │                                       └── PostgreSQL (Docker, no open port)
                            └── /github-webhook ──► 127.0.0.1:9002  (deploy listener)
Daily 03:45: familytree-backup.timer ──► pg_dump ──► Object Storage (instance principal)
Push to master ──► GitHub webhook ──► listener ──► familytree-deploy.service ──► deploy/deploy.sh
```

- **One app container.** The ASP.NET API also serves the built React frontend, so the browser only talks to one address and no CORS is needed.
- **The database has no published port.** Only the app container can reach it.
- **The app listens on `127.0.0.1` only.** The internet reaches it through Caddy, which handles HTTPS.
- **Sign-ups are by invite only.** You create the first (admin) account with a one-time setup code, then invite others with single-use links from the account menu.
- **No Oracle Cloud Console needed.** The app uses ports 80 and 443, which are already open, and backups sign in as the VM itself (instance principal), like the Facts App backups do.

Commands below assume the `opc` user and the project in `/opt/familytree-app`, next to the Facts App in `/opt/facts-app-local`. Keep it under `/opt` rather than in `/home/opc`: SELinux doesn't let systemd services run scripts from home folders, so the backup timer would fail there.

> **Don't change the VM firewall** (`firewalld`/`iptables`). Nothing in this guide needs a new port. Without access to the Oracle Console, the serial console and the other recovery tools aren't available either, so a rule that blocks SSH would lock you out of the VM for good.

## 1. Check what's on the VM

```bash
docker compose version                           # Docker with the Compose plugin
docker ps                                        # must work WITHOUT sudo (see below)
caddy version
systemctl status caddy
/home/opc/bin/oci os ns get --auth instance_principal   # prints the Object Storage namespace
uname -m                                         # aarch64 (Ampere A1)
```

If `docker ps` says *permission denied*, add `opc` to the `docker` group, then log out and back in:

```bash
sudo usermod -aG docker opc
```

The backup service runs as `opc` and needs this too.

All images used here (`postgres`, `node`, .NET) are multi-architecture, and the image is built on the VM itself, so the ARM shape needs nothing special.

## 2. Add a DuckDNS subdomain

1. On [duckdns.org](https://www.duckdns.org), add a second subdomain, for example `familytree-yourname`, and point it at the VM's public IP. It's the same IP as the Facts App.
2. If something updates your DuckDNS IP automatically, add the new name to it. The update URL accepts several domains: `...update?domains=yourname,familytree-yourname&token=...`.

## 3. Get the code and configure it

```bash
sudo install -d -o opc -g opc /opt/familytree-app      # empty folder owned by opc
git clone https://github.com/fsudzinski/FamilyTreeApp.git /opt/familytree-app
cd /opt/familytree-app
cp .env.example .env
chmod 600 .env
```

Generate the secrets:

```bash
echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)"
echo "JWT_KEY=$(openssl rand -hex 32)"
echo "SETUP_CODE=$(openssl rand -hex 16)"
```

Then edit `.env` (`nano .env`):

| Setting | Value |
|---|---|
| `POSTGRES_PASSWORD`, `JWT_KEY`, `SETUP_CODE` | from the commands above; `SETUP_CODE` is used once, in step 6 |
| `APP_PORT` | `8081` (the Facts App uses `8000`) |
| `BACKUP_BUCKET`, `BACKUP_NAMESPACE`, `OCI_REGION` | the same values as `BUCKET`, `NAMESPACE` and `--region` in `/opt/facts-app-local/scripts/backup.sh` |
| `OCI_BIN`, `OCI_AUTH` | keep `/home/opc/bin/oci` and `instance_principal` |
| `BACKUP_DIR` | keep `/var/backups/familytree` |

Don't change `POSTGRES_PASSWORD` after the first start. Postgres only reads it when it creates the database.

## 4. Build and start

```bash
docker compose -f docker-compose.prod.yml up -d --build
```

The first build takes a few minutes. Database migrations run automatically when the app starts. Check it:

```bash
docker compose -f docker-compose.prod.yml ps
curl http://127.0.0.1:8081/api/health                    # {"status":"ok"}
docker compose -f docker-compose.prod.yml logs -f app    # Ctrl+C to stop following
```

## 5. Add the site to Caddy

Caddy reads one file, `/etc/caddy/Caddyfile`. To keep the two apps apart, that file only imports one file per site from `/etc/caddy/sites/`. Editing one app's file can't break the other's.

1. Back up the current config:
   ```bash
   sudo cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.bak
   sudo mkdir -p /etc/caddy/sites
   ```
2. Move the Facts App's site block (`yourname.duckdns.org { ... }`) into its own file. Open it with `sudo nano /etc/caddy/sites/facts-app.caddy` and paste the block.
3. Replace the whole of `/etc/caddy/Caddyfile` with:
   ```
   import /etc/caddy/sites/*.caddy
   ```
   If the old file started with a global options block (a bare `{ ... }` at the very top), keep that block above the `import` line. It can't go in the site files.
4. Add this app's block, then set your DuckDNS name in it (and `APP_PORT`, if you changed it):
   ```bash
   sudo cp /opt/familytree-app/deploy/Caddyfile.snippet /etc/caddy/sites/familytree.caddy
   sudo nano /etc/caddy/sites/familytree.caddy
   ```
   Use `cp`, not `mv`, so the file gets the right SELinux label for `/etc/caddy`.
5. Check and apply. A reload with a broken config keeps the old one running, so the Facts App stays up:
   ```bash
   sudo caddy validate --config /etc/caddy/Caddyfile
   sudo systemctl reload caddy
   ```

Caddy gets a Let's Encrypt certificate for the new name within a few seconds. Open `https://familytree-yourname.duckdns.org`. You should see the login page. Check that the Facts App still works too.

If the Facts App's deploy steps copy its Caddyfile to `/etc/caddy/Caddyfile`, change them to copy to `/etc/caddy/sites/facts-app.caddy` instead. Otherwise its next deploy removes the `import` line and this site with it.

## 6. Create your account

Open:

```
https://familytree-yourname.duckdns.org/register?invite=<SETUP_CODE from .env>
```

This first account is the **admin**, which is the only account that can invite others. The setup code stops working as soon as an admin exists. You can leave it in `.env` or clear it; nothing needs restarting either way.

### Inviting a friend

Account menu (your initial, top right) → **Invite a friend** → **Create invite link** → **Copy**, and send them the link. Each link:

- works **once** and **expires after 7 days**
- can be revoked in the same dialog while it's unused
- is shown only when it's created, because the server stores just a hash of it

Your friend gets their own, separate account. They can't see your trees, and you can't see theirs.

## 7. Backups

`deploy/backup.sh` works like the Facts App backup:

1. It dumps the database with `pg_dump` and checks that the dump can be read back.
2. It writes a `.sha256` checksum next to the dump.
3. It uploads both to `BACKUP_BUCKET` under `familytree/`, using instance principal.
4. It deletes local copies in `/var/backups/familytree` that are older than 14 days.

Dumps are small (tens of kilobytes to a few megabytes), so the bucket keeps every one.

1. Create the local folder, and run a backup by hand:
   ```bash
   sudo install -d -o opc -g opc -m 700 /var/backups/familytree
   /opt/familytree-app/deploy/backup.sh
   /opt/familytree-app/deploy/restore.sh --list      # the new dump and .sha256 are in the bucket
   ```
2. Schedule it daily at 03:45, after the Facts App backup:
   ```bash
   sudo cp /opt/familytree-app/deploy/systemd/familytree-backup.service \
           /opt/familytree-app/deploy/systemd/familytree-backup.timer /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now familytree-backup.timer
   sudo systemctl start familytree-backup.service              # one test run through systemd
   journalctl -u familytree-backup.service -n 30 --no-pager    # should end with "Backup completed successfully"
   systemctl list-timers familytree-backup.timer               # next run
   ```

### A copy outside Oracle

The bucket is in the Oracle account you can't log in to. If Oracle suspended the account or reclaimed the free-tier VM, the VM and the bucket could be lost together. Now and then, for example monthly, copy the latest backups to your own computer. From PowerShell or a terminal on your computer:

```powershell
scp "opc@<vm-ip>:/var/backups/familytree/familytree-*.dump*" .
scp "opc@<vm-ip>:/var/backups/facts-app/facts-app-*" .
```

`restore.sh` accepts a local file, so you can copy a dump back to the VM and restore it from there.

### Restoring

```bash
cd /opt/familytree-app
deploy/restore.sh --list                                                    # backups in the bucket
deploy/restore.sh familytree/familytree-20261223T034512Z.dump               # from the bucket
deploy/restore.sh /var/backups/familytree/familytree-20261223T034512Z.dump  # or a local file
```

The script:
1. checks the checksum, when the backup has one
2. checks that the dump can be read
3. asks you to type `restore`
4. stops the app, replaces **all** data in one transaction, and starts the app again

Try it once while there's little data in the app, so you know it works before you need it.

## 8. Automatic deployment from GitHub

A push to `master` deploys the app by itself, following the same pattern as the Facts App:

1. GitHub sends a webhook to `https://familytree-yourname.duckdns.org/github-webhook`.
2. Caddy forwards it to the listener on `127.0.0.1:9002` (`deploy/webhook/listener.py`, `familytree-webhook.service`). The listener checks GitHub's signature and accepts only pushes to `master` of this repository.
3. The listener only writes the file `/opt/familytree-app/.deploy-requested`. It never runs commands itself, so even a forged request could at most deploy what's already on GitHub.
4. `familytree-deploy.path` notices the change and starts `familytree-deploy.service`, which runs `deploy/deploy.sh` as `opc`.

`deploy/deploy.sh`:
1. backs up the database (`deploy/backup.sh`)
2. fast-forwards the code to `origin/master`
3. rebuilds and restarts with Docker Compose
4. waits for `/api/health` to answer

If the new version doesn't become healthy within 2 minutes, it rebuilds and starts the previous commit again. It refuses to run when the code on the server has local changes, runs one deployment at a time, and deploys again if another push arrived meanwhile.

### Set it up

1. Add the webhook settings to `.env`. Generate the secret, and keep it for step 5:
   ```bash
   cd /opt/familytree-app
   echo "WEBHOOK_SECRET=$(openssl rand -hex 32)"
   nano .env
   ```
   Add these lines at the end, with the generated secret:
   ```
   WEBHOOK_SECRET=<the generated secret>
   WEBHOOK_PORT=9002
   DEPLOY_BRANCH=master
   DEPLOY_REPO=fsudzinski/FamilyTreeApp
   ```
2. Install and start the listener and the deploy trigger:
   ```bash
   sudo cp deploy/systemd/familytree-webhook.service deploy/systemd/familytree-deploy.path \
           deploy/systemd/familytree-deploy.service /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now familytree-webhook.service familytree-deploy.path
   systemctl status familytree-webhook.service --no-pager   # "Listening on 127.0.0.1:9002/github-webhook"
   ```
3. Route the webhook in Caddy. Open `sudo nano /etc/caddy/sites/familytree.caddy` and make it look like this, with your domain:
   ```
   familytree-yourname.duckdns.org {
       encode gzip
       request_body {
           max_size 5MB
       }
       handle /github-webhook {
           reverse_proxy 127.0.0.1:9002
       }
       handle {
           reverse_proxy 127.0.0.1:8081
       }
   }
   ```
   Then:
   ```bash
   sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
   sudo systemctl reload caddy
   ```
4. Test a deployment by hand. With nothing new on `master`, it only reports that:
   ```bash
   sudo systemctl start familytree-deploy.service
   journalctl -u familytree-deploy.service -n 20 --no-pager
   ```
5. In GitHub, open the repository's **Settings → Webhooks → Add webhook**:
   - **Payload URL:** `https://familytree-yourname.duckdns.org/github-webhook`
   - **Content type:** `application/json`
   - **Secret:** the `WEBHOOK_SECRET` from step 1
   - **Which events:** *Just the push event*

   After saving, GitHub sends a *ping*. Under **Recent Deliveries** it should show response `200` with `pong`.

### Following deployments

```bash
journalctl -u familytree-deploy.service -f          # deployments as they happen
journalctl -u familytree-webhook.service -n 20      # received webhooks
```

In GitHub, **Recent Deliveries** shows each webhook and the listener's answer. `202 Deployment requested` means a deployment was started.

If a change updates `deploy/webhook/listener.py` or the files in `deploy/systemd/`, the running listener and units keep the old version until you copy and restart them as in step 2 (`sudo systemctl restart familytree-webhook.service`).

## Updating to a new version

With automatic deployment (step 8), pushing or merging to `master` is all that's needed. To deploy by hand instead, for example before step 8 is set up:

```bash
cd /opt/familytree-app
deploy/deploy.sh          # backup, update, rebuild, health check, rollback on failure
```

Migrations run automatically on start. If `deploy/systemd/` or `deploy/Caddyfile.snippet` changed, copy them again as in steps 5, 7 and 8.

## What's protected, and what isn't yet

Protected:
- **HTTPS only.** The login cookie is `HttpOnly`, `Secure` and `SameSite=Strict`, so scripts can't read it and other sites can't use it.
- **Sign-ups only with an invite link** or the one-time setup code.
- **Every API call checks that the data belongs to the signed-in user.**
- **Login lockout:** 5 wrong passwords lock the account for 15 minutes.
- **Rate limit:** 10 login, register or invite-check requests per minute per IP address.
- **Session length:** 8 hours, renewed while you use the app. After that you're sent to the login page.
- **Security headers** (CSP, HSTS, no framing), and no Swagger UI in production.
- **Network exposure:** the database isn't reachable from outside, and the app is only reachable through Caddy.

Not yet:
- **There's no "forgot password" email.** A forgotten password has to be reset on the server. A small admin command for this would be a good next addition.
- **Accounts can't be deleted from the app yet.**
- **Marking a tree "public" doesn't share it yet.** It's only stored, and nobody else can see it.

## Troubleshooting

| Problem | Check |
|---|---|
| `502` from Caddy | `docker compose -f docker-compose.prod.yml ps`; is `APP_PORT` in `.env` the same as in `/etc/caddy/sites/familytree.caddy`? If both are right, look for SELinux denials: `sudo ausearch -m avc -ts recent` |
| App restarts in a loop | `docker compose -f docker-compose.prod.yml logs app`: a missing or too short `JWT_KEY`, or a wrong `POSTGRES_PASSWORD`, is reported at startup |
| Backup: `permission denied ... docker.sock` | `opc` isn't in the `docker` group yet (step 1) |
| Backup timer: `Permission denied` running `backup.sh` | The project must be under `/opt`, not in a home folder (SELinux); also check `ls -l deploy/backup.sh` shows it as executable |
| Backup: `NotAuthorizedOrNotFound` from `oci` | `BACKUP_BUCKET`, `BACKUP_NAMESPACE` or `OCI_REGION` differs from the Facts App script |
| Webhook delivery shows `401 Invalid signature` | The secret in GitHub differs from `WEBHOOK_SECRET` in `.env`. After changing `.env`: `sudo systemctl restart familytree-webhook.service` |
| Webhook delivery shows `502` | The listener isn't running: `systemctl status familytree-webhook.service` |
| Push accepted (`202`) but nothing deployed | `journalctl -u familytree-deploy.service -n 50`: the deploy may have found local changes in `/opt/familytree-app`, or a failed backup stopped it |
| "Too many attempts" | Wait a minute (rate limit) or 15 minutes (account lockout) |
| Certificate not issued | The DuckDNS name must point at the VM's IP: `dig +short familytree-yourname.duckdns.org`; then `journalctl -u caddy` |
