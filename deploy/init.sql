\getenv app_password APP_DB_PASSWORD
CREATE ROLE tradetrack LOGIN PASSWORD :'app_password' NOSUPERUSER NOCREATEDB NOCREATEROLE;
REVOKE ALL ON DATABASE tradetrack FROM PUBLIC;
GRANT CONNECT ON DATABASE tradetrack TO tradetrack;
CREATE SCHEMA tradetrack AUTHORIZATION tradetrack;
ALTER ROLE tradetrack SET search_path = tradetrack;
