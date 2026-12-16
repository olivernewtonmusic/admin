# Song requests admin

Oliver Newton's admin page for song requests, served at [admin.olivernewton.uk](https://admin.olivernewton.uk/).
Customers pick songs at [portal.olivernewton.uk](https://portal.olivernewton.uk/) (the `portal` repo) with a 4-digit PIN. Everything (customers, PINs,
requests and the rekordbox library) lives in one Google Sheet, run by the Apps Script in `apps-script/Code.gs`.

| File | What it is |
| --- | --- |
| `index.html` | The admin page: customers and PINs, requests, library upload |
| `config.js` | The Apps Script web app URL and the customer page address |
| `rekordbox.js` | Reads a rekordbox XML export and tidies titles (Clean/Dirty copies merged) |
| `apps-script/Code.gs` | The backend. Paste it into the Google Sheet's Apps Script |

## Set up (once, about 10 minutes)

### 1. Make the Google Sheet
1. Go to [sheets.new](https://sheets.new) and name the sheet **Song requests**.
2. **Extensions > Apps Script**. Delete the code that's there, paste all of `apps-script/Code.gs`, then press Save.
3. Go back to the sheet and reload the page. A **Song requests** menu appears after a few seconds.
4. **Song requests > Set up the sheet**. Google asks for permission the first time:
   Continue > pick your account > *Google hasn't verified this app* > **Advanced** > **Go to … (unsafe)** > Allow.
   That warning is normal for your own scripts.
5. **Song requests > Set admin password**. This is the password for the admin page.

You now have three tabs: **Customers**, **Requests** and **Library**.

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

## How safe is it?
It's meant to be simple, not bank-level:
- Customers need a 4-digit PIN. After 30 wrong PINs in 10 minutes, PIN logins pause for 10 minutes.
- The admin password is checked by the sheet and is never in this page's code. 10 wrong tries pauses admin logins.
- The web app URL is public (it's in `config.js`), but it only answers to a PIN or the password.
- Customer details stay in your Google Sheet. Don't share the sheet with anyone who shouldn't see them.
