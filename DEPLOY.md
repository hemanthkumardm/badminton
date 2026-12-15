# 🚀 SmashFam — Free Firebase Firestore + Vercel Auto-Updating PWA

Your Mac can stay completely off, every `git push` updates everyone's phone automatically, and both **Firebase Spark (Firestore)** and **Vercel Hobby** are **$0/month**!

---

## Step 1: Create a Free Firebase Firestore Database
1. Go to [console.firebase.google.com](https://console.firebase.google.com) → **Create a project** (free Spark plan, no credit card).
2. In the left menu, click **Build → Firestore Database → Create database** → choose **Production mode** → pick your nearest region → **Enable**.
3. Go to **Project Settings (⚙️) → Service accounts → Generate new private key** and download the `.json` file.

---

## Step 2: Publish Free on Vercel (from GitHub)
1. Go to [vercel.com/new](https://vercel.com/new) and import `hemanthkumardm/badminton`.
2. Under **Environment Variables**, add **one** variable:
   - **Name:** `FIREBASE_SERVICE_ACCOUNT_JSON`
   - **Value:** Paste the entire contents of your downloaded Firebase service-account `.json` file.
3. Click **Deploy**.
4. Verify `https://<your-vercel-url>/api/health` returns:
   ```json
   { "ok": true, "mode": "firebase-firestore", "groups": 1 }
   ```

---

## Step 3: Share the Auto-Updating PWA Link
Send `https://<your-vercel-url>/join/FAMILY` in your family WhatsApp group:
- **Android:** Tap the **Install** button inside the app (or Chrome `⋮ → Install app`).
- **iPhone:** Tap **Share → Add to Home Screen**.

Every future `git push` to `main` automatically deploys to Vercel and updates everyone's installed PWA!
