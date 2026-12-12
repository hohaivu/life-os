# Auth

The auth domain protects the life-os app. life-os is a single-user app for its owner. Read this page to find the login rules and the registration policy.

## Terms

- **Owner**: the only User account. It is the first account that registers.
- **Session**: a cookie that proves a login. Pages and data APIs require a session.

## Registration policy

- `POST /api/auth/register` creates the owner account only.
- The route returns HTTP 403 when a User row exists. It creates no user.
- The route creates the first account when the User table is empty.
- Reason: the app has one user, so open registration is not allowed.

## Login policy

- Login stays required for every app page and every data API.
- Sign-in uses email and password. Optional 2FA (TOTP) and QR code login also apply.
- Unauthenticated requests to data APIs are rejected.
- Reason: the owner data must stay private.

## Entry points

| Entry point                  | Code                                    | Purpose                                      |
| ---------------------------- | --------------------------------------- | -------------------------------------------- |
| `POST /api/auth/register`    | `src/routes/api/auth/register.ts`       | Creates the owner account once.              |
| `POST /api/auth/login`       | `src/routes/api/auth/login.ts`          | Starts a session for the owner.              |
| Route guard                  | `src/lib/auth-middleware.ts`            | Requires a session for app pages and APIs.   |
