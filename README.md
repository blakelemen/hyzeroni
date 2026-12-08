# Hyzeroni

Digital Disc Golf CTPizza Challenge with TechDisc telemetry.

## TechDisc API connection

The initial extension verifies a TechDisc API connection and listens for new throw telemetry using the v2 API.

1. Serve the project as a static site (locally or hosted).
2. Paste a TechDisc Play token with throw access and select **Connect**.
3. Make a throw. New telemetry appears in the live feed; low-speed attempts are shown as such.

The Play token is kept in page memory only. It is not stored between visits. A TechDisc Play subscription is required. The extension calls `GET /v2/time` to verify the token and seed the cursor, then waits for throws at `GET /v2/throws/latest/wait`.

See the [TechDisc API getting-started guide](https://api.techdisc.com/v2/docs/getting-started.html) for token access, endpoint behavior, and API limits.
