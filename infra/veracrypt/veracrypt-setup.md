# VeraCrypt Volume Encryption Runbook (VPS: `147.79.67.234`)

This guide covers encrypting **PostgreSQL PGDATA** and **WAL/backup archives** at rest using **VeraCrypt (AES-256-XTS + SHA-512)**.

## 1. Architecture & Threat Model
- Protects against physical disk seizure, decommissioned VPS snapshot exposure, and cold backup theft.
- **Important production trade-off**: Because VeraCrypt volumes require explicit unlocking after a VPS reboot, PostgreSQL MUST NOT start against an unmounted `/mnt/secure-pgdata` directory (otherwise it would initialize an empty unencrypted DB). Our systemd override and CI/CD script verify the mount sentinel before starting/migrating.
- At **10x–100x scale**, evaluate supplementing or migrating to **LUKS2 + Tang/Clevis**, **cloud KMS disk encryption**, and **application-layer envelope encryption** for zero-downtime automated failovers.

## 2. One-Time Provisioning on Ubuntu/Debian VPS (`root@147.79.67.234`)

```bash
# Install VeraCrypt CLI
sudo add-apt-repository ppa:unit193/encryption -y
sudo apt-get update && sudo apt-get install -y veracrypt

# Create 50 GB encrypted container (non-interactive)
sudo mkdir -p /var/secure-volumes /mnt/secure-pgdata
sudo veracrypt --text --create /var/secure-volumes/pgdata.vc \
  --volume-type=normal \
  --size=50G \
  --encryption=AES \
  --hash=SHA-512 \
  --filesystem=ext4 \
  --random-source=/dev/urandom

# Mount encrypted container
sudo veracrypt --text --non-interactive \
  /var/secure-volumes/pgdata.vc /mnt/secure-pgdata

# Initialize mount sentinel and ownership for PostgreSQL
sudo mkdir -p /mnt/secure-pgdata/pgdata /mnt/secure-pgdata/backups
sudo touch /mnt/secure-pgdata/.veracrypt_mounted
sudo chown -R 999:999 /mnt/secure-pgdata/pgdata
```

## 3. Hardening Recommendations
1. **Store VeraCrypt keyfiles/passphrases outside the VPS** (e.g., Vault / 1Password / offline recovery kit). Never commit keys to GitHub.
2. **Swap & Core Dump Hardening**: Encrypt swap (`cryptsetup` / disable swap on DB host) and disable core dumps (`ulimit -c 0`).
3. **Backup Rotation**: Run `pg_dump -Fc` directly into `/mnt/secure-pgdata/backups/`, then replicate encrypted archives offsite (S3/B2 with client-side age/GPG encryption).
4. **Reboot Recovery Drill**: Alert immediately via uptime monitor if `/api/v1/health` fails after host reboot so on-call mounts the volume via `infra/veracrypt/mount-encrypted-pg.sh`.
