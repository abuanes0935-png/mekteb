# Encrypted Firestore backup (read-only)

This utility creates a local, encrypted, read-only snapshot of the configured Al-Falah Firestore database. It does not modify Firestore, deploy anything, change security rules, or upload data to a third party.

## Scope

- Defaults to project ID from `firebase-applet-config.json` and the named database `ai-studio-staffoperationsg-e2f8d130-aa23-4053-bece-1bd96496ac16`.
- Enumerates every top-level collection and recursively reads every document and nested subcollection.
- Preserves document IDs and paths, and encodes Firestore Timestamp, GeoPoint, Bytes, and DocumentReference values with explicit type markers.
- Encrypts the complete snapshot using AES-256-GCM before writing it. The encryption key is never generated, printed, or stored by the script.
- Verifies the encrypted payload by decrypting it in memory before writing the file.
- Writes a new file with restrictive permissions to `private-backups/` (ignored by Git); it refuses to overwrite an existing file.

## Requirements

- Node.js 22.18 or newer and dependencies installed (`npm install` or `bun install`).
- Google Cloud Application Default Credentials for an identity that has read/list access to the target Firestore database. The identity may need an IAM role such as Cloud Datastore Viewer; the project administrator must grant only the minimum required access.
- Do not create or download a service-account key for this workflow. Prefer a managed runtime identity or user ADC.

## Run locally

1. Authenticate using Google Cloud ADC in a trusted local terminal: `gcloud auth application-default login`.
2. Generate a 32-byte encryption key locally: `openssl rand -hex 32`.
3. Set the key in the terminal environment as `BACKUP_ENCRYPTION_KEY`. Never paste it into chat, commit it, or save it in the repository.
4. Run: `BACKUP_ENCRYPTION_KEY="$BACKUP_ENCRYPTION_KEY" npm run backup:firestore`.
5. Keep both the encrypted backup file and its key in separate, secure locations. Copy the encrypted file to approved private storage after verifying its presence and size.

Optional environment variables:
- `FIREBASE_PROJECT_ID` — overrides the project ID from the app config.
- `FIRESTORE_DATABASE_ID` — overrides the named database ID.
- `BACKUP_OUTPUT_DIR` — changes the local output directory.

## Important limitations

- This is a Firestore-only backup. It does not back up the server JSON store, PostgreSQL, Firebase Storage, or other external media. Those stores require separate backup procedures before migration.
- This script has not been run against production data as part of the code change. Successful execution and restore testing are still required.
- A backup is not considered complete until the operator confirms the expected database, checks collection/document counts, retains the encryption key safely, and performs a restore test in an isolated database/project.
- Large databases may require more memory because the script builds the snapshot before encryption.
- IAM permission errors must be resolved by the project administrator; do not weaken Firestore security rules to make backup work.

## Encrypted application JSON backup

The application also stores operational records in `data/db.json` (or the configured `DATA_DIR/db.json`). This is separate from Firestore and must be backed up separately.

- Run: `BACKUP_ENCRYPTION_KEY="$BACKUP_ENCRYPTION_KEY" npm run backup:app-json`.
- The script reads the existing database file only; it will not create a seed database or silently back up an empty file.
- If `DATA_DIR` is explicitly configured, that directory must exist and contain `db.json`. Otherwise the script follows the project's local data-directory selection and then checks the existing `/tmp/alfewz-data/db.json` fallback.
- It validates the JSON, encrypts the original bytes with AES-256-GCM, decrypts and verifies the SHA-256 and byte-for-byte content in memory, then writes a new private `.app-backup.enc` file.
- The app JSON may contain student/staff information and embedded media data. Treat the encrypted backup as highly confidential and keep its key separate.

This does not back up PostgreSQL or Firebase Storage objects stored outside the JSON database.


## Encrypted PostgreSQL backup

The Finance ledger and related SQL-backed records use PostgreSQL. This is a separate data store from Firestore and `data/db.json`.

- Install the PostgreSQL client tools locally; the `pg_dump` executable must be available on `PATH`.
- Configure `SQL_HOST`, `SQL_DB_NAME`, and `SQL_ADMIN_USER` / `SQL_ADMIN_PASSWORD` (or the supported legacy `SQL_USER` / `SQL_PASSWORD`) in the trusted local environment. Use a database account with the minimum read privileges needed by `pg_dump`.
- Set the same locally-held 32-byte `BACKUP_ENCRYPTION_KEY` used by the other backup scripts. Never paste the key or database password into chat or commit either value.
- Run: `BACKUP_ENCRYPTION_KEY="$BACKUP_ENCRYPTION_KEY" npm run backup:postgres`.
- The script runs `pg_dump` in custom format, encrypts the result with AES-256-GCM, decrypts and verifies its SHA-256 and byte-for-byte contents in memory, then writes a new `.postgres-backup.enc` file with restrictive permissions.
- `POSTGRES_BACKUP_MAX_BYTES` optionally sets a maximum uncompressed dump size in bytes (default 256 MiB). The current implementation buffers the dump in memory, so use a conservative limit appropriate to available RAM.
- The encrypted file is written under `private-backups/` by default. Keep the encryption key in a separate secure location.

**Database restore is not automated or verified.** The separate decryption utility validates the encrypted container, payload format, byte length, and SHA-256 before writing a local custom-format dump file with restrictive permissions. It never runs `pg_restore` and refuses to overwrite an existing output file.

To prepare a dump for an isolated restore, set `POSTGRES_BACKUP_FILE` to the encrypted backup path, `POSTGRES_RESTORE_FILE` to a new local output path, and `BACKUP_ENCRYPTION_KEY` in the trusted terminal, then run:

```sh
npm run decrypt:postgres-backup
```

After verifying the generated dump, use `pg_restore` manually against an isolated, disposable PostgreSQL database (never production). Validate schema, row counts, and application-level records there before relying on the backup. This decryption step is not itself a restore test.

The PostgreSQL backup does not include Firestore, the app JSON store, or Firebase Storage/external media. All four scopes need independent backup and restore validation.
