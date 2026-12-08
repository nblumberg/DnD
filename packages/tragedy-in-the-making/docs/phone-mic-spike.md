# Spike: transcribing from players' phones

**Status:** prototype only. Written without a phone or an HTTPS setup to test on, so everything below
marked *unverified* is from general knowledge of browser behavior, not from running it here.

## What exists

- `public/phone-mic.js`: an opt-in "Voice (experimental)" card on the player page. When on, the phone's
  browser speech recognition sends each finished utterance to `POST /api/transcript`, and the server logs
  it under the player's name (source `phone`). It also asks for a screen wake lock.
- The card is **hidden unless the page is a secure context and the browser has speech recognition**, so over
  plain `http://<LAN-IP>:3000` you will not see it.

## The blocker: HTTPS

Browsers expose the microphone and speech recognition only to secure contexts (HTTPS, or `localhost`).
Phones reach the app at `http://<LAN-IP>:port`, which is not secure. Ways around it:

| Approach | Notes |
|---|---|
| Tunnel (Cloudflare Tunnel, ngrok) | Easiest. Real HTTPS and a shareable URL, but traffic goes through a third party. Fine for a game; mind the DM key in the URL. |
| Local CA (mkcert) + HTTPS server | Private to the LAN, but every phone must install and trust the CA. Fiddly on iOS. |
| Self-signed cert | Every phone gets a warning, and speech recognition may still refuse. Not recommended. |
| Chrome flag on each Android phone | `chrome://flags/#unsafely-treat-insecure-origin-as-secure`, add `http://<LAN-IP>:3000`. Good for a quick personal test only. *Unverified.* |

## Likely problems (all *unverified*)

- **Screens must stay on.** Backgrounded or locked pages usually lose speech recognition and the mic. The
  prototype requests a screen wake lock, which helps on recent Chrome and Safari but is not guaranteed.
- **iOS Safari** has speech recognition but it is reported to be less reliable (stops on its own, system
  prompts). Android Chrome is the likelier success.
- **Cloud processing.** Browser speech recognition usually sends audio to the vendor's servers.
- **Battery and heat** with continuous recognition on every phone.
- **Crosstalk.** Each phone hears the others at the table, so lines can be logged twice, under different
  names. Per-player attribution is the main benefit but this is the main flaw.
- **Acting vs. dictation.** Shouted, dramatic, or in-character speech transcribes worse than calm speech.

## How to try it

1. Get HTTPS in front of the app (tunnel is simplest) and open the player URL on an Android phone in Chrome.
2. Join, then tap **Share my voice (experimental)** and allow the microphone.
3. Speak; entries should appear in the DM log under your name. Check the DM console's log and the export.
4. Note: dropouts when the screen dims, duplicate entries from nearby phones, accuracy on fantasy words.

## Recommendation

Keep the DM-laptop room mic as the primary record (no HTTPS needed, one place to manage). Treat phone mics
as an optional extra for attribution, only worth the HTTPS setup if you want per-speaker transcripts and
can live with crosstalk. If attribution matters, a single good room mic plus speaker diarization (a cloud
service, or running pyannote alongside Whisper) may be a better route than phones.
