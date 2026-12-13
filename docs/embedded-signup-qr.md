# Connect a number with a QR code (Meta Embedded Signup)

Settings → WhatsApp has two ways to connect a number:

* **Manual** — paste the Phone Number ID, the WABA ID and a System User
  token. Always available.
* **Connect with QR** — Meta's official Embedded Signup popup. The
  business owner signs in with Facebook, picks the WhatsApp Business
  Account and number and, when the number already lives on the
  **WhatsApp Business app**, scans a QR code from that phone. The number
  keeps working on the phone *and* becomes reachable from wacrm
  ("coexistence"). Nothing is typed or copied.

The QR card only appears when the deployment is configured for it.

## What it does

1. Opens Meta's popup with the Facebook JS SDK (`FB.login` with your
   Embedded Signup configuration).
2. Receives the chosen `phone_number_id` and `waba_id` from the popup
   and a 30-second `code`, and posts them to
   `POST /api/whatsapp/embedded-signup`.
3. The server exchanges the code for the business token
   (`GET /oauth/access_token`, with the app secret — it never reaches
   the browser), verifies the number, subscribes the WABA to the app
   and stores the token encrypted, exactly like the manual form.
4. * WhatsApp Business app number (QR flow): the number is already
     registered, so `/register` is skipped, and the one-time contacts +
     chat-history sync is requested (`POST /{phone}/smb_app_data`).
   * New Cloud API number: it is registered with a generated two-step
     PIN, shown once in the UI.

Messages the business sends from the phone afterwards arrive as
`smb_message_echoes` webhooks and are stored in the thread as agent
messages; the phone's history and address book arrive on `history` and
`smb_app_state_sync`. None of those start flows, automations or the AI
assistant, and none change unread counts.

## Setup

### 1. Meta App

* **Facebook Login for Business → Settings**: turn on Client OAuth
  login, Web OAuth login, Enforce HTTPS, Embedded Browser OAuth Login
  and Login with the JavaScript SDK. Add your wacrm domain to **Allowed
  Domains for the JavaScript SDK** and to **Valid OAuth Redirect URIs**
  (HTTPS only).
* **Facebook Login for Business → Configurations**: create a
  configuration with the **WhatsApp Embedded Signup** login variation
  and copy its **Configuration ID**.
* **WhatsApp → Configuration → Webhooks**: besides `messages`, subscribe
  to `smb_message_echoes`, `history`, `smb_app_state_sync` and
  `account_update`.

### 2. Environment

```
META_APP_ID=<app id>
META_APP_SECRET=<app secret>
META_EMBEDDED_SIGNUP_CONFIG_ID=<configuration id>
```

If `META_APP_SECRET` lists several apps' secrets, also set
`META_EMBEDDED_SIGNUP_APP_SECRET` to the secret of the app in
`META_APP_ID`.

### 3. Database

Apply migration `071_whatsapp_config_onboarding_method.sql`.

## Who can use it

* **Your own numbers** — people with a role on the Meta App (admin,
  developer, tester) can run the popup for businesses they manage as
  soon as the configuration exists.
* **Your customers' numbers** — Meta requires the app to be a **Tech
  Provider** (or Solution Partner): business verification, and App
  Review for advanced access to `whatsapp_business_management` and
  `whatsapp_business_messaging`. Until that is approved, customers see
  an error inside Meta's popup.

## Limits set by Meta for WhatsApp Business app numbers

* WhatsApp Business app 2.24.17 or newer; keep the app open while
  onboarding and syncing.
* Linked devices (WhatsApp Web, desktop) are unlinked during onboarding
  and can be linked again afterwards. WhatsApp for Windows and WearOS
  are not supported on a shared number.
* Groups, disappearing and view-once messages, live location and calls
  are not mirrored. Broadcast lists on the phone become read-only.
* Throughput is capped at 20 messages per second.
* The contacts + history sync can be requested once, within 24 hours of
  onboarding. History covers up to 180 days; media only for the last
  14 days, and wacrm stores media from the phone as a labelled text row
  (for example `[image] caption`), not as an attachment.
* Messages sent from the phone stay free; messages sent through wacrm
  are billed by Meta at Cloud API rates.

Source: [Onboarding WhatsApp Business app users](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users).

## Troubleshooting

* **The card does not appear** — `META_APP_ID` or
  `META_EMBEDDED_SIGNUP_CONFIG_ID` is missing or not numeric, or the
  signed-in user is not an admin of the account.
* **The button stays disabled** — the Facebook SDK did not load; an ad
  blocker or a strict network policy is blocking
  `connect.facebook.net`.
* **"Meta rejected the sign-up code"** — the code lives 30 seconds, or
  the secret does not belong to the app in `META_APP_ID`.
* **Connected, but messages sent from the phone do not appear** — the
  app is not subscribed to `smb_message_echoes`.
