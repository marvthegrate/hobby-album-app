# Hobby Album

A local app for Windows, macOS and Linux that turns photos of your hobbies into a static website. You make an album per hobby, choose the fields it needs, add photos, and press Publish. GitHub stores the site and Cloudflare Workers serves it.

## Run it

You need [Node.js](https://nodejs.org) 20.9 or newer, and [Git](https://git-scm.com/downloads). On Windows, run the commands below in Command Prompt. PowerShell may refuse to run `npm`; if it does, type `npm.cmd` instead.

```bash
git clone https://github.com/marvthegrate/hobby-album-app.git hobby-album
```

```bash
cd hobby-album
```

```bash
npm install
```

```bash
npm start
```

The app opens at http://localhost:4321 and is only reachable from your own computer. Press Ctrl+C in the terminal to stop it. If that port is taken, choose another with `npm start 4400`.

## Put it online (once)

You need a GitHub account and a Cloudflare account.

### 1. Make your own GitHub repository

Your albums are stored next to the app, so you need a repository of your own. Create an empty one on GitHub, without a README. Make it private unless you want your content and its history to be public.

In this folder, point Git at your repository and push:

```bash
git remote set-url origin https://github.com/YOUR-NAME/YOUR-REPO.git
```

```bash
git push -u origin main
```

Git must be able to push without asking for a password, or Publish won't work. Git for Windows takes care of this by asking you to sign in on the first push. On other systems, either run `gh auth login`, or use an SSH key that doesn't prompt and the repository's `git@github.com:` address.

### 2. Connect Cloudflare

In the [Cloudflare dashboard](https://dash.cloudflare.com), open **Workers & Pages**, create an application, and import your GitHub repository. Use these settings:

| Setting | Value |
| --- | --- |
| Project name | `hobby-album`, or another name if you also change `name` in `wrangler.jsonc` to match |
| Build command | `npm run build` |
| Deploy command | `npx wrangler deploy` |

When the first deployment finishes, your site is live at a `workers.dev` address, shown in the dashboard.

### 3. Use your own domain (optional)

The domain must be in the same Cloudflare account. A subdomain works well if you already have a website, and leaves that site as it is.

1. Open this Worker in the dashboard and go to **Settings**, then **Domains & Routes**.
2. Add a **Custom Domain** and enter the full address, such as `hobbies.example.com`.

Cloudflare creates the DNS record and certificate. If it reports a conflict, that address already has a DNS record. Check what it's for before you remove it.

### 4. Tell the app its address

In the app, click the site title, enter your site's address and save. Shared links will then show a picture.

### Publishing

From then on, **Publish** in the app commits your albums and pushes them, and Cloudflare rebuilds the site.

## Good to know

- Photos are resized to at most 2000 pixels and stripped of metadata, including GPS location. The app doesn't keep the originals, so keep your own copies.
- Albums appear on the site once they contain an item.
- Renaming an album, item or field keeps its web address and contents.
- Everything lives in `content/`: `data.json` for text, `photos/` for pictures. Deleted photos remain in the Git history.
- Publish only commits `content/`. If you change the code or the design, commit and push that yourself.

## Change the design

Edit `src/theme/style.css` for the look and `src/site.js` for the page structure. Reload the preview to see the result.

## Development

`npm test` runs the tests, which GitHub also runs on Windows, macOS and Linux after every push. `npm run build` writes the site to `dist/`.

## License

[MIT](LICENSE). The bundled Bricolage Grotesque font has its own license, the [SIL Open Font License](src/theme/bricolage-LICENSE.txt).
