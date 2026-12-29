# Android News Flow

Start Fyodor with `pnpm dev:all`. The PC sends matching headlines to ntfy.sh
over HTTPS while the application is running. Android can receive alerts and
open the hosted alert feed or publisher links from any Internet connection.
The separate full News Flow reader runs on your home network.

## Subscribe once

1. Install **ntfy** on Android and allow notifications.
2. Open **News Flow → bell → Phone connection and delivery test** on the PC.
3. Scan the QR code to subscribe in ntfy. If the camera cannot open the link,
   expand **Enter topic manually**, copy the topic, and leave **Use another server**
   off in ntfy. Resubscribe here if you previously used the PC's custom server.
4. Select a shared **News alert trigger** and **Save settings**. Use **Send test
   notification** with phone Wi-Fi off. Confirm it appears with the screen locked
   and opens the alert feed. Use **Open alert feed** to read it in a browser.

The subscription uses a generated, stable topic and has no ntfy login. Anyone
with the topic link can read or publish to it. Keep the topic and QR code private.
The hosted service applies [message limits](https://docs.ntfy.sh/publish/#limitations).

## Home reader

Expand **Home news reader** in the bell and open the local link with the existing
`reader` login. The read-only page shares classification rules with the desktop.
Its provider, date, and search choices affect browsing on that phone. It can read
collected history, export matching items and show P1 research references.

`pnpm news:phone:restart` rebuilds and restarts just the home reader on port 8005.
The Windows inbound rule allows the selected LAN address and local subnet.
Storage, MT5 and desktop Vite use their existing listeners. If Windows refuses
to install the reader rule, start `pnpm news:phone` from an Administrator terminal.

## Delivery

Desktop and Android share the Off, Priority 1 only, Priority 1 + Priority 2, and
All new headlines settings, plus the publication-age limit. The desk controls
desktop sounds and popups. Android controls phone notification sounds.

The notifier runs in storage even after closing the desktop browser. Live arrivals
can be recovered for 15 minutes after collection, subject to the saved settings.
Provider startup, history searches, research references, and consumed arrivals
remain silent. Failed publishing retains the cursor for retry. The test button
checks whether ntfy.sh accepts the message. Confirm delivery on the phone itself.

Single notifications link to the article. Batches link to the hosted alert feed
and include numbered article URLs. Batches split as needed to fit the hosted
message limit. Publication and collection use Jakarta time (WIB).
