# Altar Servers site: going live with real accounts

The site has two modes.
- **Demo mode** (default): works right away in one browser. Not secure. Logins: ADMIN / admin123 and 0001 / member123.
- **Live mode**: real ID + password accounts and a roster everyone shares. Uses Firebase (free Spark plan is enough).

IMPORTANT: open the site with VS Code "Live Server" or put it on a web host. Double-clicking index.html no longer works because the page uses modules.

## Set up Firebase (about 15 minutes)

1. Go to https://console.firebase.google.com and click **Add project**. Turn Google Analytics off.
2. **Build > Authentication > Get started > Sign-in method > Email/Password > Enable > Save.**
3. **Build > Firestore Database > Create database.** Choose "production mode" and a location near you (for example asia-southeast1).
4. In Firestore open the **Rules** tab, delete what is there, paste the whole of `firestore.rules`, and click **Publish**.
5. Click the gear > **Project settings** > "Your apps" > the **</>** (Web) icon > register the app. Copy the `firebaseConfig` values into `config.js`.
6. Create the first admin (one time only, by hand):
   - **Authentication > Users > Add user.** Email: `first-admin@servers.srlma.app`  Password: pick a strong one. Copy the **User UID** shown.
   - **Firestore > Data > Start collection** named `members`. Document ID = the User UID you copied. Add these fields:
     `id` (string) = ADMIN01   `name` (string) = your name   `role` (string) = admin   `active` (boolean) = true   `mustChange` (boolean) = false   `email` (string) = first-admin@servers.srlma.app
   - **Start collection** named `loginIds`. Document ID = ADMIN01. Fields: `email` (string) = first-admin@servers.srlma.app   `uid` (string) = the User UID.
7. Open the site, choose **Member sign in**, and sign in with ID `ADMIN01` and your password.
8. Go to **Admin** in the top bar to add members. Each gets an ID number and a temporary password; they choose their own password the first time they sign in.

## Daily use
- **Visitors** see announcements, this Sunday's servers and About. They cannot change anything.
- **Members** sign in, press Spin once per Sunday, and see their role.
- **Admins** can assign a server to a role, remove names, clear the roster, post/edit/delete announcements, add or deactivate members, reset passwords and make other admins.
- **Forgotten password:** an admin presses Reset password on that member and gives them the new temporary password.
- **Removing a member** takes away their access. Their hidden login stays in Firebase Authentication and can be deleted there if you like.

## Notes
- The values in `config.js` are not secrets. The Firestore rules in `firestore.rules` are what protect your data, so make sure you published them (step 4).
- Names on the roster are public to visitors.
- Every open slice on the wheel has the same chance. Filled slices are greyed out and cannot be chosen.
- To use the site on the internet, upload the folder to Firebase Hosting, Netlify or any HTTPS host.
