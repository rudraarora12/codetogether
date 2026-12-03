# Deploy CodeTogether with private rooms

The hosted beta supports invitations, code editing, downloads, and file history. Run Project stays available in the local development app. Deploy one backend instance so its Socket.IO rooms, active documents, and persistent disk stay together.

## Firebase

Use one Firebase project for the frontend and backend. Enable the Email/Password and Google providers you intend to offer, and authorize the frontend hostname in Firebase Authentication. Email/password signup sends a verification link before hosted sign-in. Anyone with a verified email can create a room when the optional email allowlist is empty. Room owners share invitations to grant teammates access.

## Backend

Build and deploy the repository's Dockerfile. Attach a persistent disk at /app/server/storage and make it writable by the container's node user. Configure these environment settings in the hosting environment.

| Variable | Value |
| --- | --- |
| NODE_ENV | production |
| PORT | The host-assigned port, or 5001 |
| CODETOGETHER_STORAGE_DIR | /app/server/storage |
| FRONTEND_URL | The exact HTTPS frontend origin. Separate multiple origins with commas. |
| FIREBASE_PROJECT_ID | The Firebase project ID |
| BETA_ALLOWED_EMAILS | Optional comma-separated list of allowed emails. Omit or leave empty for open signup. |

Project files, room metadata, room membership, invites, and file history use this disk. Back it up. For the beta, the volume is the source of truth. Chat and live presence reset on backend restart. Your laptop's storage is excluded from the build. Upload a project again after signing into the hosted beta to make it available there.

Set the backend health check to /api/health. The backend must accept Socket.IO traffic over HTTPS and WebSockets. Keep the Firebase Auth emulator disabled in production.

## Frontend

Build the existing Vite frontend with Node 24. Set the following build environment variables and rebuild the deployment.

| Variable | Value |
| --- | --- |
| VITE_HOSTED_BETA | true |
| VITE_API_URL | HTTPS backend origin |
| VITE_SOCKET_URL | HTTPS backend origin |
| VITE_FIREBASE_PROJECT_ID | Same Firebase project ID as the backend |
| VITE_FIREBASE_API_KEY | Firebase web app config |
| VITE_FIREBASE_AUTH_DOMAIN | Firebase web app config |
| VITE_FIREBASE_* | Other fields from the same Firebase web app config |

Keep the existing SPA route rewrite so direct room links open correctly.

## Verify on two networks

Run `npm run test:hosted` to check the backend locally with test-signed identities. Use real Firebase accounts for the deployment check below.

1. Sign in with a verified email and upload a sample project.
2. Create an invite and open it on another device using a second verified email. Links expire after seven days. Redeeming a link grants that account ongoing room access.
3. Verify live edits, file history, and download from both devices. Verify an account without room access cannot open the bare room URL.
4. Restart the backend and verify the project, membership, and file history still load.

Local development still uses npm run fullstack and its existing demo profiles. Use separate local and hosted data directories.
