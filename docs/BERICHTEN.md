# Berichten: the 2dehands inbox in PhoneDeals

Read `docs/DESIGN.md` (look, UI rules) first. This feature is optional: whoever skips it uses the app exactly as before.

## How it works

- Each PhoneDeals user can link their own 2dehands account. Only on the version with accounts on the own PC (`online/home.js`). Without accounts (`web.js`) and on a web host the feature does not exist: `me.user.messages` is missing and the page hides everything about it.
- Linking: PhoneDeals opens a separate Edge window **on the PC**, with an empty temporary profile, on the 2dehands login page. The user logs in there. PhoneDeals never asks for or sees the password. When 2dehands confirms the session, the server stores only its cookies and closes the window.
- That window only makes sense for someone sitting at the PC, so linking works only when the request comes from the PC itself (loopback address of the socket, no forwarding headers). After that, chats work on every device of that user.
- Storage: `pb/2dehands.json`, `{ "<user id>": { "cookie": "..." } }`, written atomically. `pb/` is not in git. Who manages the PC can reach these sessions; the UI says so before linking.
- 2dehands is only asked while a PhoneDeals page asks us. No background polling. Answers are kept 25 s per user; requests at the same time share one.
- A 401 of 2dehands = expired. A 403 = ask `message-count` once: 401 there means expired, anything else blocked. After blocked or a 429: no request for that user for 15 minutes. No retries, no attempts to get around a block.

## API of PhoneDeals

`me.user` gets `messages: { linked: boolean, here: boolean }`; `here` = this request comes from the PC itself. Every answer that carries `user` has it: login, signup, settings and Telegram too, because `send()` in session.js replaces `me` with it. All routes need a session; writes have the usual Origin and Content-Type checks. Never answer 401 for a 2dehands problem: the page reads 401 as "logged out of PhoneDeals".

| Route | Answer |
|---|---|
| `POST /app/messages/link` `{}` | starts the login window: 202 `{ state: "waiting" }`; again while waiting: the same, no second window; 403 `here` when not at the PC; 409 `busy` while another user is linking; 503 `browser` when Edge is not found, `blocked` during the pause |
| `GET /app/messages/link` | `{ state: "off" \| "waiting" \| "linked" \| "closed" \| "timeout" \| "blocked" }`; closed = window closed before the login was done; blocked = 2dehands refused while the login was checked (the pause); gives up after 10 minutes |
| `DELETE /app/messages/link` | stops a waiting window and forgets the session; 200 `me` |
| `GET /app/messages` | 200 `{ unread, chats: [chat] }`, newest first, at most 50 |
| `GET /app/messages/chat?id=` | 200 `{ messages: [{ id, from: "me" \| "them" \| "system", text, at }] }`, oldest first, at most the last 150 |
| `POST /app/messages/read` `{ id }` | 204, marks the chat as read at 2dehands |
| `POST /app/messages/send` `{ id, text }` | 204; text trimmed, 1 to 2000 characters |

`chat` = `{ id, listingId, title, name, last: { text, from, at }, unread }`. `unread` at the top is the sum over the chats. Missing values are `null` (also `from`, when 2dehands does not say who, and the `id` of a message), numbers are numbers; a missing `unread` is 0.
Errors: 409 `unlinked` (never linked), 409 `expired` (2dehands no longer accepts the session; it is forgotten, so `linked` becomes false), 503 `blocked` (the 15 minute pause), 503 `tweedehands` (no or an unreadable answer), 503 `refused` (2dehands did not take this message), 400 `message` (wrong id or text), 429 `throttle` (more than 10 sent per minute).
Sending is never retried automatically: a time-out may still have been delivered. That gives 503 `unsure`, and so does every other answer that is no clear yes (2xx) or no (4xx). When fetching the xsrf token fails, nothing was sent: `tweedehands`.

## Requests to 2dehands

Unofficial, taken from the MIT project jasp-nerd/marktplaats-mcp. Base `https://www.2dehands.be`, header `Cookie`, `Origin`, `Referer`, `X-Requested-With: XMLHttpRequest`, the `User-Agent` of server.js, 15 s time limit, `redirect: "manual"`.

- `GET /messages/api/rpc/conversations.getConversations?input=<encodeURIComponent(JSON {json:{limit,offset}})>` -> `{ result: { data: [conversation] } }`
- `GET /messages/api/rpc/conversations.getMessagesForConversation?input=<... {json:{conversationId}}>` -> `{ result: { data: { messages } } }`
- `POST /messages/api/rpc/conversations.markAsRead` `{ json: { conversationId } }`, with `x-mp-xsrf`
- `POST /messages/api/rpc/conversations.sendTextMessage` `{ json: { conversationId, text, checkRudeLanguage: true } }`, with `x-mp-xsrf` -> `{ result }`. Read from the script of the 2dehands inbox page on 2026-12-26; the address of the MIT project (`/conversations/<id>/message`) no longer works. A 4xx can also be their check on rude language.
- The first two fall back on a 404 to `GET /messages/api/conversations/?offset=0&limit=50` (`_embedded["mc:conversations"]`) and `GET /messages/api/conversations/<id>/messages/?offset=0&limit=150&expand=actions,mc:messages:0:150` (`_embedded["mc:message"]` or `["mc:messages"]`).
- Accept `result.data` and `result.data.json`. An unknown shape: 503 `tweedehands`, and log the route name, status and key names, never values, text or cookies.
- `x-mp-xsrf`: fresh before every write, from `GET /`, `"xsrfToken":"..."` in the HTML
- `GET /header/messages/message-count` -> 200 with a valid session, else 401; confirms the login

Conversation: `conversationId` (or `id`), `itemId`, `title`, `unreadMessagesCount` (or `unreadCount`), `otherParticipant: { id|userId, name|displayName }`, `latestReceivedDate` (or `lastMessageAt`), `latestMessage` (or `lastMessage`)`: { text, senderId, from, messageType }` (`from` "system" or `messageType` "systemMessage" = system; else compare `senderId` with the other participant).
Message: `messageId`, `text`, `receivedDate`, `from` "me" | "otherParticipant" | "system". The old route has no `from` but `senderId`, to compare with `_embedded.otherParticipant.id`. Skip messages without text.
The login page is `/identity/v2/login`.

## Screens

- **Button "Berichten"** in `#nav` under Analyse, icon `i-chat` (speech bubble, same stroke), exactly the look of the links next to it, but a `<button>`: it opens a panel and is no route. Hidden unless `me.user.messages` exists. The sliding indicator stays on the current page. While the panel is open the button has the colour of an active link and `aria-expanded="true"`.
- **Badge**: a child of the button, not of the icon (icons are hidden from 641 to 1023px), top right of the button, macOS red (`#d70015` with white text, both themes), 18px high, pill, 11px/600, tabular, 2px ring in the colour behind it, "99+" as maximum, hidden at 0. The button's accessible name says "Berichten, 3 ongelezen".
- **Panel** from 1024px: a floating card next to the rail, left `calc(var(--rail) + 12px)`, top 72px, width 400px, height `min(640px, 100dvh - 96px)`, radius 16, `--raised`, `--line-strong` border, `--shadow-float`. Not modal: the page behind it stays usable. Fades and moves 8px in. Below 1024px: the bottom sheet of `createSheet`. Escape closes; focus goes back to the button.
  - List: 44px photo of the ad when `selectors.byId(listingId)` knows it (else the phone icon), name (600) with the time right, ad title, last message on one line ("Jij: " before an own one), a dot and bold text when unread.
  - Chat: back button, name and ad title (opens the ad in PhoneDeals when known), day labels, bubbles: own on the right in `--ink`/`--ink-on`, other on the left in `--sunken`, system centred and small. Newest at the bottom, scrolled there; new messages keep that position only when the user was at the bottom. Text keeps line breaks; links stay plain text. Below it a growing textarea (max 5 lines) and send button. Enter sends, Shift+Enter makes a new line; on touch Enter makes a new line.
  - A draft survives a failed send, closing the panel and a refresh of the list. Own messages show directly as "Versturen…" and become final after 204. On `unsure`: "We weten niet of je bericht is aangekomen. Kijk op 2dehands voor je het opnieuw stuurt."
  - Not linked: explanation, "Verbind met 2dehands", and the privacy line. `here` false: "Verbinden kan alleen op de pc waar PhoneDeals draait. Daarna werken je chats ook op dit toestel."
  - Expired, blocked, offline, loading and "Nog geen gesprekken" each have a state.
- **Polling**: `GET /app/messages` every 30 s while linked, at once when the page becomes visible, and the open chat along with it when the list says it changed. Stops when unlinked, expired or signed out; on `blocked` waits 15 minutes.
- **Notification** (macOS look, see below) for every chat whose last message is from "them", is unread and is newer than what this page knew. The first answer after loading is the baseline: badge only, no notifications. None for the chat that is open and visible.
  - 344px wide, radius 18, min-height 64, padding 12, blurred glass: dark `rgb(40 40 42 / .78)` with a `rgb(255 255 255 / .18)` hairline, light `rgb(246 246 246 / .82)` with `rgb(0 0 0 / .1)`; blur 30px saturate 180%; `--shadow-float`; opaque with `prefers-reduced-transparency`. Left a 38px rounded square (radius 9): the ad's photo or a green (`#34c759`) tile with a white chat icon. Title 13px/600 = name, one line; body 13px, at most 2 lines = message.
  - A round 20px close button half over the top left corner, shown on hover and keyboard focus, always on touch. A click on the rest opens that chat.
  - Slides in from the nearest side edge (from above or below on a phone). Stays 8 s, not while the pointer or focus is on it. 8px between them, at most 4 at once: the oldest goes. A newer message of the same chat replaces its notification. Announced with `role="status"`. Above open sheets (popover, like the toast).
- **Setting** in the account sheet, section "Berichten": "Plaats van meldingen" with Rechtsboven (default), Rechtsonder, Linksboven, Linksonder. Per device, localStorage `phonedeals-meldingen`, applies at once and shows an example notification. On a phone only above or below counts, and the notification is as wide as the screen minus 16px. Also there: linked or not, link / unlink.
- **Start-up steps**: a new last step 4 of 4, "Wil je je 2dehands-chats hier zien?", with "Verbind met 2dehands" and "Nu niet", plus the privacy line. Skipping it leaves the app as it was. When `here` is false: the text above and "Verder". Without `me.user.messages` there are 3 steps as before. Users who are already onboarded are not asked again.
- Privacy line: "Je logt in op 2dehands zelf: je wachtwoord zien we niet. Je sessie staat op de pc waar PhoneDeals draait, dus de beheerder van die pc kan erbij. 2dehands staat geautomatiseerd gebruik zonder toestemming niet toe en kan je account beperken."

## Templates and the first message

- `me.user.settings.templates`: `[{ name, text }]`, at most 5. name 1 to 30 characters on one line, text 1 to 500 characters, line breaks kept. Part of `PUT /app/settings`. A body without `templates` (an older open tab) keeps the stored ones; `[]` means none. Users who never saved any get the 3 examples in `DEFAULTS`. The JSON of the list is at most 6000 bytes, because the settings field in PocketBase holds 10000.
- Placeholders in a text: `{model}` (model and storage) and `{prijs}` (asking price). They are filled in on the page when a template is chosen. A value the ad does not have stays as `{prijs}`, and a text with a placeholder left in it cannot be sent or copied. Never fill in EUR 0.
- `POST /app/messages/start` `{ listingId, text }` -> 200 `{ id }`: the first message to the seller of an ad. `id` = the new chat, or `null` when it cannot be found yet. Text 2 to 2000 characters; the limit per minute and the error codes of `send`, plus 409 `exists`: there is a chat about this ad already, nothing was sent. Never retried.
- 2dehands: `POST /v/api/asq` `{ itemId, message }` (plain JSON, no `json` around it) with `x-mp-xsrf`. Read from the scripts of the listing page on 2026-12-30. Only `success: true` is a yes; the answer holds no chat id, so the list is asked once more and matched on `itemId`. A header `x-amzn-waf-action` on any answer = their bot check: nothing arrived, `blocked`, and no attempt to get around it.
- **Button "Stuur bericht"** in the detail panel, only with an account. When the inbox already has a chat about this ad it says "Open gesprek" and opens that chat: never a second first message.
- **Sheet "Stuur bericht"** (`js/compose.js`, loaded on the first click): the ad, the templates as buttons, a text box, "Versturen" and "Kopieer en open". Nothing is sent without a click on "Versturen", one ad at a time. No bulk sending.
- Not linked, or no `me.user.messages`: only "Kopieer en open". That copies the text and opens the ad on 2dehands. It is also the way out when 2dehands refuses. After `unsure` the page first says to look on 2dehands, because the message may have arrived.
- **"Gecontacteerd"** on the card, in the detail panel and in the list and preview of the map: there is or was a chat about this ad, or its first message was just sent (also after `exists`, never after `unsure`).
  The ids are kept per user on the device, localStorage `phonedeals-gecontacteerd-<email>` (`/app/me` gives no user id), and only added to: the list holds the newest 50 chats and is gone when the login expires. Each device fills itself from the list.
