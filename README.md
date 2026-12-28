# Luxybit Instagram Publisher

Posts Luxybit's curated flagship catalogue (`luxybit.com`, excluding Outlet items) to Instagram at an editorial luxury cadence (~2–3 feed posts, 1–2 Reels, and 1 themed Carousel per day during 9am–9pm Pacific). Runs free on GitHub Actions using Instagram's official Graph API.

- `feed.mjs` reads Luxybit's live Shopify catalog (`https://www.luxybit.com/products.json`), excludes `Outlet` / `outlet-only` items, and generates Luxybit editorial captions and hashtags (`#luxybit`).
- `publish.mjs` posts single/carousel product updates from `posts.json` and records state in `published.json` / `known.json`.
- `reel.mjs` renders 9:16 light editorial Reels with ffmpeg and royalty-free background music.
- `carousel.mjs` renders 4:5 themed luxury roundups ("Pieces from Chanel", "The bag edit", "Under $500", etc.).
- `due.mjs` enforces spacing between Reels (6h) and Carousels (20h).
- `tag.mjs` is paused until Luxybit's Meta Commerce Catalog ID is connected.

## Day to day

- **Test token & feed without posting:** Actions → Publish to Instagram → Run workflow → `check`.
- **Start posting (after rebranding & clearing old posts):** Enable `Publish to Instagram`, `Instagram Reels`, and `Instagram themed carousels`, then run `Publish to Instagram` → `drip`, interval `240`.
- **Pause:** Disable the workflows in Actions and cancel any active drip run.
- **Token expiry:** `IG_ACCESS_TOKEN` lasts 60 days; refresh in Meta Developer Console → Instagram → API setup with Instagram login and update the GitHub Actions repository secret.
