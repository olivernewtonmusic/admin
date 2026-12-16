# Oliver Newton admin

Oliver Newton's admin page, served at [admin.olivernewton.uk](https://admin.olivernewton.uk/). It does three jobs:

- **Song requests.** Customers pick songs at [portal.olivernewton.uk](https://portal.olivernewton.uk/) (the `portal` repo) with a 4-digit PIN.
- **Campaigns.** Make posters in the olivernewton.uk style, then post them to Facebook, Instagram and everywhere else.
- **WhatsApp.** Paste a customer's messages to pick out the date and booking details, then reply in one tap.

Everything (customers, PINs, requests, the rekordbox library, campaigns and Facebook groups) lives in one Google
Sheet, run by the Apps Script in `apps-script/Code.gs`.

| File | What it is |
| --- | --- |
| `index.html` | The admin page: customers and PINs, requests, library upload |
| `config.js` | The Apps Script web app URL and the customer page address |
| `rekordbox.js` | Reads a rekordbox XML export and tidies titles (Clean/Dirty copies merged) |
| `poster.js` | Draws the campaign posters (the same look as olivernewton.uk's share picture) |
| `campaigns.js` | The Campaigns tab: poster, caption, posting, sharing, Facebook groups |
| `chatparse.js` | Reads WhatsApp messages and finds the date, times, event, venue, phone and email |
| `whatsapp.js` | The WhatsApp tab: booking details from a chat, saving the customer, ready-made replies |
| `images/photos/` | Photos to put on posters (from the main site) |
| `apps-script/Code.gs` | The backend. Paste it into the Google Sheet's Apps Script |

## Set up (once, about 10 minutes)

### 1. Make the Google Sheet
1. Go to [sheets.new](https://sheets.new) and name the sheet **Song requests**. A sheet you already have works too:
   the script adds its own tabs and leaves the others alone. Just don't already have tabs with the same names.
2. **Extensions > Apps Script**. Delete the code that's there, paste all of `apps-script/Code.gs`, then press Save.
3. Go back to the sheet and reload the page. A **Song requests** menu appears after a few seconds.
4. **Song requests > Set up the sheet**. Google asks for permission the first time:
   Continue > pick your account > *Google hasn't verified this app* > **Advanced** > **Go to … (unsafe)** > Allow.
   That warning is normal for your own scripts.
5. **Song requests > Set admin password**. This is the password for the admin page.

You now have five tabs: **Customers**, **Requests**, **Library**, **Campaigns** and **Groups**.

### 2. Turn it into a web app
1. In Apps Script: **Deploy > New deployment**. Click the gear and choose **Web app**.
2. Execute as: **Me**. Who has access: **Anyone**. Press **Deploy** and copy the **Web app URL** (it ends in `/exec`).
3. Paste that URL into `config.js` here and into `config.js` in the `portal` repo.

When you change `Code.gs` later: **Deploy > Manage deployments > pencil > Version: New version > Deploy**.
The URL stays the same.

### 3. Add your music
1. In rekordbox: **File > Export Collection in xml format**.
2. Open the admin page > **Library** > choose that file. You can share the whole collection or just one playlist.
3. Press **Upload to the sheet**. Do this again whenever you add music. Requests already made stay linked.

### 4. Add a customer
**Customers > New customer**, fill in their details, then **Send on WhatsApp**. The message has a link
that logs them straight in, plus the PIN for next time.

### Web addresses
Both sites are GitHub Pages with their own domain (the `CNAME` file in each repo). In Cloudflare's DNS for
olivernewton.uk there are two CNAME records, both **DNS only** (grey cloud) so GitHub can issue the HTTPS certificate:

| Name | Target |
| --- | --- |
| `portal` | `olivernewtonmusic.github.io` |
| `admin` | `olivernewtonmusic.github.io` |

## Using it
- **Their list**: change a request's status (New, Added, Played, Can't get). Customers see "Oliver's got it" when
  it's Added.
- **Download for rekordbox** saves a `.m3u8` playlist of their Must play and Would like songs (both Clean and Dirty
  copies if you have them). In rekordbox use **File > Import > Import Playlist**.
  It uses the file paths from the computer you exported the XML on.
- **New PIN** moves their list to a new PIN. **Switch off** stops the PIN working, for example after the event.
- You can edit the Google Sheet directly. Add a customer as a row with no PIN, then use
  **Song requests > Give PINs to new customers**.

## Campaigns

1. **Poster**: type the lines, pick a photo (or upload one), and drag the sliders to frame it. There are four sizes:
   Post (4:5), Square, Story (9:16) and Wide (for Facebook groups and link previews).
2. **Caption**: it writes itself from the poster until you edit it. Hashtags go on the end of every caption.
3. **Save** keeps the campaign in the sheet. After that, changes save themselves.

Then send it out:

| Where | How |
| --- | --- |
| Facebook Page and Instagram | **Post now** posts straight to both (set up below) |
| Instagram Stories, TikTok, WhatsApp, anything else | On your phone, **Share Post / Story / …** opens the share menu with the poster. The caption is copied, so paste it in |
| YouTube posts, Twitch | Download the poster and copy the caption. There's no way for a website to post there for you |
| Facebook groups | Add each group once. For each campaign, **Copy & open** copies the caption and opens the group; attach the Wide poster, paste and post. Ticks show which groups you've done |

Why not everything automatic? Facebook switched off posting to groups from apps in 2024. TikTok only lets
apps that have passed its review post publicly. YouTube posts and Twitch have no way for apps to post at all.

### Connect Facebook and Instagram (once)
1. Make your Instagram a **professional** account (Creator or Business) and link it to your Facebook Page
   (Instagram: Settings > Account type and tools; or Facebook Page settings > Linked accounts).
2. Go to [developers.facebook.com/apps](https://developers.facebook.com/apps/) > **Create app**. Pick the use case for
   managing everything on your Page, and add the Instagram one too.
3. **App settings > Basic**: copy the **App ID** and **App secret**.
4. Open the [Graph API Explorer](https://developers.facebook.com/tools/explorer/), pick your app, then
   **Get User Access Token** with: `pages_show_list`, `pages_manage_posts`, `pages_read_engagement`,
   `business_management`, `instagram_basic`, `instagram_content_publish`. Choose your Page and Instagram when asked.
   Copy the token.
5. In the admin: **Campaigns > Connect Facebook & Instagram**, paste the three things, press **Connect**.

The script swaps the token for a Page token that doesn't run out and keeps it in the Apps Script's Script
Properties, never in the web page. If you change your Facebook password, connect again.

After your first post, check it from someone else's account. While a Facebook app is in **Development** mode its
posts can be hidden from everyone except you. If that happens, switch the app to **Live** in the app dashboard
(Facebook asks for a privacy policy link first).

Instagram allows about 100 posts a day from apps and captions up to 2,200 characters. The Facebook API version
is at the top of `Code.gs` (`GRAPH`). Facebook retires each version after about two years, so update it when they
email you about it.

## WhatsApp

The WhatsApp tab doesn't connect to WhatsApp itself, so there's nothing to sign up for or pay, and WhatsApp
Business keeps working on your phone as normal. (Linking a website to the WhatsApp Business app needs a paid
partner company. A number that's only on the API can't use the phone app.)

1. **Get their messages in.** In WhatsApp, hold a message and tap **Copy**, then paste it into the box. You can paste
   several, one after another. For a whole chat, use **Export chat** > **Without media** (iPhone: tap their name at
   the top of the chat; Android: ⋮ > More) and upload the `.zip` or `.txt` file.
2. **Check the details.** The date, start and finish times, event, venue, phone number and email are filled in from
   the chat, and highlighted in the messages so you can see where each one came from. If there's more than one
   date, tap the right one. It understands things like *Saturday 13th March*, *20/06/27*, *next Saturday*,
   *the 22nd*, *NYE* and *7pm till midnight*, and warns you if the day and date don't match.
3. **See if you're free.** It checks the other customers in the sheet for the same date.
4. **Save.** It's matched to a customer by phone number or name, or added as a new one with a PIN. The date, venue
   and times from the chat replace the saved ones; their name, phone, email and event stay as they are.
5. **Reply.** Pick a ready-made reply (the one that fits, such as *I'm free* or *Already booked*, is marked). It's
   filled in with their name, date and details. **Open in WhatsApp** opens the chat with the message typed out,
   so you just press send. Change the replies with **Edit replies** (they're saved on that device).

The chat itself stays on your device. Only the details you save go into the Google Sheet. Each customer's page has
a **Reply or paste a chat** button that opens this tab for them.

## How safe is it?
It's meant to be simple, not bank-level:
- Customers need a 4-digit PIN. After 30 wrong PINs in 10 minutes, PIN logins pause for 10 minutes.
- The admin password is checked by the sheet and is never in this page's code. 10 wrong tries pauses admin logins.
- The web app URL is public (it's in `config.js`), but it only answers to a PIN or the password.
- Customer details stay in your Google Sheet. Don't share the sheet with anyone who shouldn't see them.
- Your Facebook and Instagram keys are kept in the Apps Script (Script Properties), not in the sheet or this page.
  Anyone with your admin password could post as you, so keep it to yourself.
