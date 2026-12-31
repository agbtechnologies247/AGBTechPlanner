# VeraCrypt Volume Reboot & Recovery Runbook

PostgreSQL data on the VPS lives on an encrypted VeraCrypt volume mounted at `/mnt/secure-pgdata`. Because the volume password is not stored on disk, it **must be remounted manually after every reboot** before PostgreSQL or the API starts.

## Procedure After VPS Reboot

1. SSH into the VPS as an authorized operator.
2. Verify the volume is not yet mounted:
   ```bash
   ls -la /mnt/secure-pgdata
   ```
   If `.veracrypt_mounted` is missing, proceed.
3. Mount the encrypted volume (you will be prompted interactively for the passphrase):
   ```bash
   sudo veracrypt --text --mount /var/lib/veracrypt/pgdata.vc /mnt/secure-pgdata --pim=0 --protect-hidden=no
   ```
4. Confirm the mount sentinel and PGDATA directory are present:
   ```bash
   ls -la /mnt/secure-pgdata/.veracrypt_mounted /mnt/secure-pgdata/pgdata
   ```
5. Start PostgreSQL and verify connectivity:
   ```bash
   sudo systemctl start postgresql
   pg_isready -h 127.0.0.1 -p 5432
   ```
6. Reload the API & frontend processes:
   ```bash
   pm2 reload agbtech-planner-api
   pm2 reload agbtech-planner-web
   ```
7. Verify health endpoints:
   ```bash
   curl -sf http://127.0.0.1:4020/api/v1/health
   curl -sfI http://127.0.0.1:3020/login | head -n 1
   ```
8. Confirm the external uptime probe returns green and no alerts are firing in the private Slack ops channel.
