#!/bin/sh
set -eu

# Creates the non-superuser runtime role used by the API container.
# Keeps POSTGRES_USER (planner_owner) strictly for schema migrations.
RUNTIME_PW="${PLANNER_RUNTIME_PASSWORD:-change_me_runtime_dev}"

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  --set=runtime_pw="$RUNTIME_PW" <<-'EOSQL'
  SELECT format(
    'CREATE ROLE planner_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD %L',
    :'runtime_pw'
  )
  WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'planner_runtime') \gexec

  SELECT format(
    'ALTER ROLE planner_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD %L',
    :'runtime_pw'
  ) \gexec

  GRANT USAGE ON SCHEMA public TO planner_runtime;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO planner_runtime;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public
    GRANT USAGE, SELECT ON SEQUENCES TO planner_runtime;
EOSQL
