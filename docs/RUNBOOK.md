# NEXORA AI — Runbook

What to do for backups, a broken server, updates and tests. Commands are run in the project folder.

## 1. Backups on this PC

```powershell
npm run db:backup
```

Writes `backups/nexora-<time>.dump`, restores it into a temporary database to prove that it works, and removes backups older than 14 days.
Nothing runs this by itself on your PC: run it regularly, and copy the folder to another disk now and then.

A backup contains everything that is in the database, including private notes, customers and files. It does **not** contain `.env`.
Without `NEXORA_MASTER_KEY` from `.env`, connected services have to be connected again. Keep a copy of that file in a password manager.

Check an older file again:

```powershell
npm run db:backup:check -- nexora-20261221-152053.dump
```

## 2. Restore

1. Stop the API, the worker and the web app.
2. Put the backup into a new database. The running one is not touched:

   ```powershell
   npm run db:restore -- nexora-20261221-152053.dump
   ```

3. Swap the names. The old database stays as `nexora_old`:

   ```powershell
   docker compose exec -T postgres psql -U nexora -d postgres -c "ALTER DATABASE nexora RENAME TO nexora_old" -c "ALTER DATABASE nexora_restored RENAME TO nexora"
   ```

4. Start everything again and look at your data. Delete `nexora_old` only when you are sure.

If the backup is older than the program, run `npm run db:migrate` before step 4.
Jobs that were waiting in Redis at the time of the backup are picked up again by the safety check after about 15 minutes.

## 3. The server

There is no SSH. A terminal on the server, from a PC with an AWS sign-in:

```powershell
aws ssm start-session --target INSTANCE_ID
```

Then, as `sudo -i` in `/opt/nexora`:

| Question | Command |
|---|---|
| Is everything running? | `docker compose -f docker-compose.prod.yml ps` |
| What went wrong? | `docker compose -f docker-compose.prod.yml logs --tail 100 api worker` |
| Did the backup work? | `journalctl -u nexora-backup -n 20` |
| Is the disk full? | `df -h /` |
| Which version runs? | `cat current-tag` |

| Problem | What happens by itself | What you do |
|---|---|---|
| A program crashes | Docker starts it again | Read the logs |
| The server restarts | All containers start again | Nothing |
| A new version does not start | `deploy.sh` goes back to the previous version. Changes to the database stay | Read the output, fix, release again |
| AI providers fail | Other providers are tried, then the run ends with an explanation | Retry later |
| A key was exposed | — | Withdraw it at the provider, put the new one into Parameter Store (`/nexora/env/…`), run `deploy.sh` with the current tag |
| Someone got into an account | — | The person changes the password: this ends all other sessions |

## 4. The server is gone

The backups in S3 and the keys in Parameter Store are not on the server. Data since the last nightly backup is lost (up to 24 hours).
If the disk still exists, its volume was kept: attach it to another server first, it is newer than any backup.

1. `terraform apply` creates a new server. Point the domain to the new address if it changed.
2. Release the same version again (`infrastructure/deploy/release.sh`). The database is empty now.
3. On the server: `docker compose -f docker-compose.prod.yml stop api worker web`
4. Fetch the newest backup: `aws s3 ls s3://BUCKET/backups/` and `aws s3 cp s3://BUCKET/backups/FILE backups/`
5. `docker compose -f docker-compose.prod.yml exec -T postgres sh /scripts/backup.sh restore FILE`
6. Swap the names as in section 2, with `docker compose -f docker-compose.prod.yml` in front, then `docker compose -f docker-compose.prod.yml up -d`

Allow one to two hours. Steps 3 to 6 were practised on this PC with the production stack; steps 1 and 2 need AWS and were not.

## 5. Production stack on this PC

For tests before a release. It uses its own database, never yours.

1. Copy `.env.production.example` to `.env.production` and fill it in, with `SITE_ADDRESS=localhost`, `WEB_ORIGIN=https://localhost:8443`,
   and in addition `STACK_NAME=nexora-check`, `HTTP_PORT=127.0.0.1:8081`, `HTTPS_PORT=127.0.0.1:8443`, `BACKUP_DIR=./backups/check`.
2. Start it, and open https://localhost:8443 (the browser warns, because this certificate is self-made):

   ```powershell
   docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build --wait
   ```

3. Create the first account:

   ```powershell
   docker compose -f docker-compose.prod.yml --env-file .env.production run --rm api node apps/api/src/create-account.js
   ```

4. Remove it again, with its database:

   ```powershell
   docker compose -f docker-compose.prod.yml --env-file .env.production down -v
   ```

## 6. Load test

`infrastructure/load/people.js` plays people who click through the pages for 50 seconds. Run it only against the stack of section 5, started with
`RATE_LIMIT_API_PER_MIN=100000`, because all test people share one account.

```powershell
docker run --rm --network host -e BASE_URL=https://localhost:8443 -e LOAD_EMAIL=... -e LOAD_PASSWORD=... -e PEOPLE=25 -v "${PWD}/infrastructure/load:/load:ro" grafana/k6:1.4.2 run /load/people.js
```
