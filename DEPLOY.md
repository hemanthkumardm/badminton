# 🚀 SmashFam — GitHub → Vercel Auto-Updating PWA Setup ($0/month)

Every time you push an update to GitHub, **Vercel automatically deploys it**, and your family's installed **PWA** updates automatically—**no re-sharing APKs ever needed**, and it works on both **Android** and **iPhone**!

---

## Step 1: Create a Free Cloud SQLite Database (Turso)
1. Go to [turso.tech](https://turso.tech) and sign up (free Starter plan, no credit card).
2. Create a database named `smashfam`.
3. Copy:
   - `TURSO_DATABASE_URL` (e.g. `libsql://smashfam-yourname.turso.io`)
   - `TURSO_AUTH_TOKEN` (from **Create Token**)

---

## Step 2: Push to GitHub & Deploy to Vercel (Free)
1. Push this repository to GitHub:
   ```bash
   git add .
   git commit -m "SmashFam Badminton PWA"
   git branch -M main
   git remote add origin https://github.com/<your-username>/<your-repo>.git
   git push -u origin main
   ```
2. Go to [vercel.com/new](https://vercel.com/new), import your GitHub repository, and add the two Environment Variables:
   - `TURSO_DATABASE_URL`
   - `TURSO_AUTH_TOKEN`
3. Click **Deploy**. You'll get a permanent HTTPS link like `https://smashfam.vercel.app`.

---

## Step 3: Family Installs It Once (Auto-Updates Forever)
Share `https://smashfam.vercel.app/join/FAMILY` in your family WhatsApp group:
- **Android:** Tap the **"Install"** banner inside the app (or Chrome `⋮ → Install app`).
- **iPhone:** Tap **Share → Add to Home Screen**.

From then on, whenever you run `git push`, everyone gets the newest version automatically!

*(Optional: If anyone still wants an Android `.apk` that loads your live PWA and auto-updates from Vercel, run `CAPACITOR_SERVER_URL="https://smashfam.vercel.app" npm run apk:debug` once.)*
