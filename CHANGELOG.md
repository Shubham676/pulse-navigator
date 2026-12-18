# Pulse Navigator changelog

Newest first. The version and date also show at the bottom of the app's side menu.

## 1.20.0 (18 Dec 2026)

- **Custom dates** wherever a page has a period.
  - **Overview, Shipped orders, Cancellations, Returns, Sales analysis and Shopify store**: a new **Custom** button next to D / W / M / Q, with From and To dates (up to 400 days back). Figures are compared with the same number of days just before. Revenue by state, the consumer/business and fulfilment split, the trend chart and the weekly summary all follow the chosen dates.
  - **Analytics**
    - **Profit and loss**: 7, 30, 60, 90 days, a year, or custom dates. Amazon fees, Razorpay fees, ad spend, product cost and your expenses all cover the chosen period. A monthly expense counts once per 30 days.
    - **Time sheet**: the hourly trend, heatmap (up to 14 days) and last-year comparison follow the period.
    - **Sales projection**: the past window the projection is based on can be custom dates.
    - **Weekly comparison**: 4, 6 or 12 weeks, or the weeks in a custom range.
    - **Standard report**: 7, 30, 60 or 90 days, or custom dates.
    - **Coupons and Deals**: show what was running in a period (all time by default).
  - **Meta Ads, Google Ads, All ad channels, Marketing ROI, Competitor analysis, Negative targeting, Keyword analysis, Shipments, Courier metrics, Velocity/JustShyp shipments and Razorpay**: every period list now has **Custom dates**.
- **Phones and small tablets**: a menu button (☰) at the top left opens the section menu (for example Ads › Negative targeting), which was hidden on small screens. Tap a page, outside the menu or press Escape to close it. The top bar now fits on a phone, so the wallet and notifications show.
- **API**: new `GET /api/data/period?from=&to=` returns, for any range, Amazon transactions, Razorpay fees, Amazon ad spend, orders by hour and by day and hour, revenue by state, and the channel split (Amazon and Shopify together). The period endpoints above accept `from` and `to` (YYYY-MM-DD, Indian calendar days, both included) as well as `days`, and return `from`, `to` and `custom`. A start after the end, a start in the future, an impossible date or a range over the endpoint's limit is refused with a 400. An end date in the future is cut to today.

## 1.19.0 (12 Dec 2026)

- **Account › Security** (new page).
  - **Two-step verification**: password plus a 6-digit authenticator-app code (RFC 6238 TOTP), with 8 one-time recovery codes. Codes can't be reused. The authenticator secret is stored with AES-256-GCM encryption, and recovery codes are stored hashed. Turning it on signs out every other device.
  - **Password change**: signs out other devices.
  - **Signed-in devices**: sign out one device or all others.
  - **Recent sign-in activity**: shows wrong passwords, wrong codes and lock-outs.
  - **Tips for spotting fake sign-in pages.**
- **Sign-in**
  - A code step for accounts that use two-step verification.
  - An anti-phishing note on the sign-in page (the only real address, and that Pulse never asks for codes).
  - Accounts lock for 15 minutes after 5 wrong passwords.
  - Every attempt is logged.
- **Passwords**: at least 12 characters. Common passwords are refused, and so are passwords built from your email name or the app name. Hashing cost raised (bcrypt cost 12).
- **Sessions**
  - Signed out after 72 hours of no use (`SESSION_IDLE_HOURS`).
  - Each session records its device, IP address and whether two-step was used.
  - Expired sessions are cleaned up.
  - Inviting someone who already has an account now goes through their normal sign-in, so two-step can't be skipped.
- **Security headers**
  - No site can show Pulse inside a frame (`frame-ancestors 'none'` and `X-Frame-Options: DENY`), which blocks clickjacking.
  - `object-src 'none'`, `base-uri 'self'`.
  - HSTS for 2 years with preload.
  - `Permissions-Policy` turns off camera, microphone and location.
  - API responses are never cached (`Cache-Control: no-store`).
- **Cross-site protection**: changes are refused when the browser says the request came from another website. This is on top of the existing `x-pulse` header check. Extra allowed origins can be set with `ALLOWED_ORIGINS`.
- New API endpoints:
  - POST /api/auth/2fa
  - GET /api/account/security
  - POST /api/account/2fa/setup, /enable, /disable, /recovery
  - POST /api/account/password
  - DELETE /api/account/sessions/:id
  - POST /api/account/sessions/others
- Migration 015_security.

## 1.18.0 (12 Dec 2026)

- **Ads menu › Competitors**: three new pages.
  - **Competitor analysis**: where your ad money goes (your brand, generic, competitor brand and competitor product page searches); every competitor ASIN your Amazon ads showed on, with clicks, orders, spend, ACoS, whether Amazon placed you there or you targeted it, and a verdict (target it, negate, costly, winning) with one-click Negate; the brands behind those ASINs; **Brands you watch** (competitor brands, competitor ASINs and your own brand words) with what shoppers searching competitor brands cost you on Amazon and Google; **Page one on Amazon** for your top generic keywords (share of page one by brand and your position); **Who competes on your listings** (buy box owner, other sellers, lowest price).
  - **Negative targeting**: suggested negatives from Amazon and Google search terms: terms with clicks and no orders (threshold 5 to 30 clicks), terms over twice your target ACoS, words that keep showing up in non-converting searches (phrase negatives) and competitor ASINs (negative product targets). Your brand is never suggested. Add one or many; each goes on the campaigns where the money was spent. Your negatives list with remove, and downloads as an Amazon bulk file and a Google Ads Editor file.
  - **Keyword analysis**: totals and next-step counts, search types, words per search, 1, 2 and 3 word phrases, every search term with CTR, conversion, CPC, ACoS and next step (harvest as exact, make negative, bid down, bid up), match types, and keyword gaps between Amazon and Google. Platform and period filters.
- **Google Ads sync** now also pulls search terms (Search campaigns).
- **Amazon market data** from SP-API (Refresh Amazon data): Catalog Items search for your top keywords, competitor ASIN details (title, brand, best-seller rank) and Product Pricing offers on your own ASINs. Runs as a background job.
- Help assistant knows the new pages.
- New API: GET /api/competitors, POST /api/competitors/refresh, POST/DELETE /api/competitors/watch, GET/POST/DELETE /api/competitors/negatives, GET /api/competitors/negatives.csv?platform=amazon|google, GET /api/competitors/keywords. Migration 014_competitors.

## 1.17.0 (8 Dec 2026)

- **Ads menu › Meta and Google**: three new pages.
  - **All ad channels**: Amazon, Meta and Google ads side by side: total spend against the period before, spend per channel and share, spend by day, and a table per channel (impressions, clicks, CTR, CPC, orders, platform-reported sales and ROAS, and ROAS on sales you can see: Amazon ads sales plus Shopify orders carrying Meta or Google UTM tags).
  - **Meta Ads** and **Google Ads**: spend, impressions and CPM, clicks, CTR, cost per click, purchases or conversions, cost per purchase, platform-reported sales and ROAS, ROAS on your Shopify sales, spend and sales by day, and every campaign with the same numbers plus its Shopify orders (CSV copy). Sync now and a link to the connection; a "connect" prompt when not connected.
  - Period picker 7 to 90 days.
- Help assistant knows the new pages.
- New API: GET /api/ads/platform?platform=meta|google&days=, GET /api/ads/channels?days=.

## 1.16.0 (8 Dec 2026)

- **Help and support**: a round "?" button at the bottom right of every page opens a chat that answers how-to questions about Pulse Navigator (connecting Amazon, Shopify, Meta, Google Ads, GA4, Razorpay and shipping partners, reading each page, product costs and expenses, ROI terms, wallet and team, troubleshooting). Answers link straight to the right page. It knows which page you're on, which platforms are connected and your role, and suggests questions for the page.
- Uses the server's AI (DeepSeek or Claude) with a built-in help guide; without an AI key it answers from the guide itself. Free, up to 20 questions a minute. The conversation is kept while the tab is open; the arrow button starts a new one. Full screen on phones; Esc closes it.
- New API: POST /api/help/chat. The guide lives in server/src/help/guide.js.

## 1.15.1 (8 Dec 2026)

- Google Ads: no developer token needed. Google retired developer tokens on 9 September 2026; API access now comes from the Google Cloud project that owns the OAuth client (Explorer access, applied for on the Google Ads API overview page in Cloud console). The developer token field is gone and the header is no longer sent. Updated setup notes.

## 1.15.0 (7 Dec 2026)

- New **Razorpay** connection (Connections › Payments) for the store's own Razorpay account: key ID and key secret (Account & Settings › API Keys). Pulls every payment with its exact Razorpay fee and GST, refunds and settlements: the last 90 days on connecting, then every few hours; **Sync now**.
- Optional **webhook** (payment.captured, payment.failed, refund.processed, settlement.processed) for instant updates. Updates are applied only when the X-Razorpay-Signature matches the webhook secret; buyers' email, phone, card and UPI details are removed before an event is stored.
- The Razorpay page shows collected amount, Razorpay fees (with GST and fee %), refunds, money settled to the bank, a split by payment method, recent settlements with UTR, and how many Shopify orders paid through Razorpay match a Razorpay payment.
- **Profit and loss** uses the actual Razorpay fees for the last 30 days instead of the 2% estimate once payments are pulled; profit by SKU uses the actual fee rate.
- Shopify orders keep the Razorpay payment ID saved by Magic Checkout (`payment_ref`).
- New migration 013 (razorpay_payments, razorpay_settlements, shopify_orders.payment_ref). New API: GET /api/integrations/razorpay/summary; Razorpay uses POST /api/integrations/razorpay/sync. RAZORPAY_API_URL for testing.

## 1.14.0 (7 Dec 2026)

- **Google Ads** connection now syncs: customer ID, developer token and an OAuth client, then **Sign in with Google** on the connection page (it shows the redirect address to add to the OAuth client). Pulls daily spend, impressions, clicks, conversions and conversion value per campaign: the last 90 days on connecting, then every few hours; **Sync now**. Google Ads API v26 (GOOGLE_ADS_API_VERSION).
- **Google Analytics 4** connection now syncs: property ID and a service account key. Pulls daily sessions, users, new users, purchases and revenue by channel group, source and medium.
- **Marketing ROI**: Google Ads spend comes from the API when connected (Google ad spend entered as expenses is then ignored, like Meta); Google says ROAS next to the store ROAS; a **Google Ads campaigns** table matched to Shopify orders by utm_campaign; with GA4 connected, **Sessions** and **Conversion rate** per channel.
- Meta Ads, Google Ads and GA4 share one sync runner and job schedule (POST /api/integrations/:platform/sync). Connections that are saved but waiting on a step (Google sign-in) show as Saved, not as an error.
- New migration 012 (ga_traffic_daily). New API: GET /api/integrations/google_ads/oauth/start and /callback.

## 1.13.0 (7 Dec 2026)

- New **Analytics › Marketing ROI** page: marketing spend, sales, sales per ₹1 spent (MER), ROI after product cost, cost per new customer and break-even ROAS, against the period before; daily sales and spend chart; a table by channel (Meta ads, Google ads, Amazon ads, organic social, organic search, email/SMS/WhatsApp, other websites, direct, Amazon organic) with spend, orders, sales, share, ROAS, ROI, new customers and cost per new customer; Meta campaigns with Meta-reported purchases next to the Shopify orders that carry the campaign ID; how many Shopify orders have a known source; and a checklist of what to connect.
- **Shopify order attribution**: each order now records its UTM tags and referrer and is given a channel. UTM tags saved on the order by the checkout (Razorpay Magic Checkout's utm_* and rzp_3p_utm attributes) come first, then Shopify's last and first visit. Existing orders are re-read once on the next Shopify sync.
- **Meta Ads** connection (Connections › Ads and analytics): ad account ID and an access token with ads_read. Pulls daily spend, impressions, clicks and Meta-reported purchases and purchase value per campaign: the last 90 days on connecting, then every few hours; **Sync now** on its page. META_API_VERSION (default v26.0).
- **Google Ads** and **Google Analytics 4** connections: credentials are saved securely; spend and sessions sync come next. Until then Google ad spend can be entered as an expense.
- Expense categories **Meta ads**, **Google ads** and **Other ads**. Ad spend entered this way is used for ROI; Meta ads expenses are ignored once the Meta Ads connection is pulling spend, so nothing is counted twice.
- New migration 011 (shopify_orders UTM columns and channel, ad_spend_daily). New API: GET /api/roi?days=, POST /api/integrations/meta_ads/sync.

## 1.12.0 (3 Dec 2026)

- Connections: new **JustShyp** connection (app.justshyp.com), under Shipping and order management. Paste the API access-token from JustShyp (Settings › Shipping › API docs › Rotate key), or use your JustShyp email and password; "Save and test" checks it against JustShyp's warehouse list.
- **Shipment sync**: Pulse Navigator pulls every JustShyp shipment (all pages) and the last 30 days of NDRs and RTOs every few hours (SYNC_EVERY_HOURS), and straight after connecting. **Sync now** on the JustShyp page runs it at once and shows the last result.
- JustShyp shipments join the shared `shipments` table: they show under Orders (AWB, courier, status, NDR reason) and in Shipping partners › Shipments and Metrics, with JustShyp as the partner. Repeat syncs don't duplicate a shipment's history.
- The JustShyp page has **Live shipments** and **Track shipments** (live status, courier and last location for up to 50 AWBs), like Velocity. **Refresh location** on an order now works for JustShyp shipments too.
- New migration 010 (`integrations.last_sync_at`, `sync_message`). New API: POST /api/integrations/justshyp/sync. Shipments and tracking routes now take the partner: GET /api/integrations/:platform/shipments and POST /api/integrations/:platform/track (Velocity URLs unchanged). Optional JUSTSHYP_BASE_URL.

## 1.11.0 (3 Dec 2026)

- New **Orders** section in the icon bar. **All orders** moved here from Analytics (old links still work).
- Each order now shows its shipment from your shipping partner: AWB, courier, status (pickup pending, in transit, out for delivery, delivered, NDR, RTO), where it is now and when that was reported, and the shipping cost with the RTO charge. New **Shipment** filter (No AWB yet, In transit, NDR, RTO, Past delivery date…); search also finds AWBs and couriers. Totals for shipping cost, RTO orders and RTO charges.
- **View** on an order adds a Shipping section: partner, courier, payment mode, pickup, expected and delivered dates, NDR count, weight and zone; freight, COD, RTO, other and total charges; the full tracking timeline with locations; a Track link; and **Refresh location** for Velocity shipments (asks Velocity for the latest scan).
- **Shipping partners › Shipments**: every shipment from all partners, with filters by partner, courier, status and period, and a link to its order.
- **Shipping partners › Metrics**: courier performance by courier company (Delhivery, Xpressbees, Blue Dart, Ekart…) or by courier service. Shipments, delivered %, RTO %, NDR %, late shipments, average days from pickup to delivery, on-time %, average freight, RTO charges, shipping cost per delivered order and COD RTO %; a comparison of shipping partners; and callouts for the lowest and highest RTO and the fastest courier.
- Shiprocket and Delhivery webhooks now update shipments too, not only Velocity. Webhooks also save location, charges, payment mode, weight and zone when the partner sends them.
- New upload: **Shipping charges by AWB** (Velocity, Shiprocket or any courier's billing or shipments report with AWB, order number, courier, freight, COD and RTO charges). Charges in the report replace stored ones; tracking from webhooks is kept.
- RTO charge: the partner's figure when known, otherwise the forward freight, marked "est.".
- Table `velocity_shipments` renamed `shipments` with new columns, view `shipment_costs` (migration 009). New API: GET /api/shipping/shipments, GET /api/shipping/metrics, POST /api/shipments/:awb/locate; GET /api/orders gains `ship` filter and shipping fields, order details include `shipments`.

## 1.10.0 (3 Dec 2026)

- Velocity Shipping: **Live shipments**. Velocity's webhooks (Settings › Webhooks in the Velocity dashboard) now update each shipment the moment its status changes: AWB, order number, status, courier, type (forward, return, RTO), expected and delivered dates, tracking link and a history of every status.
- Counts and filters for pickup pending, in transit, out for delivery, delivered, NDR, RTO, returns, cancelled and past expected delivery date; search by AWB, order number or courier; last 7, 30, 90 days or a year.
- Repeated deliveries of the same event are stored once, and an older event arriving late doesn't overwrite a newer status.
- Webhook addresses accept the signing secret as an **X-API-Key** header or **Authorization: Bearer** token (Velocity's "API Key" and "Bearer Token" options), so these events are marked verified. A wrong key is refused.
- New table `velocity_shipments` (migration 008) and API: GET /api/integrations/velocity/shipments.

## 1.9.0 (3 Dec 2026)

- Connections: new **Velocity Shipping** connection (dashboard.velocity.in), under Shipping and order management. Connect with the Velocity API username and password, or an API key from the Velocity dashboard; "Save and test" signs in to Velocity to check them.
- Once connected, **Track shipments** on the Velocity page shows live status, courier, last location and time for up to 50 AWBs at once, with full details per AWB.
- Velocity events can be sent to the connection's webhook address like other platforms.
- New API: POST /api/integrations/velocity/track. Velocity sign-in tokens are reused for about 20 hours.

## 1.8.2 (27 Nov 2026)

- Amazon, Ads and other connection forms: browsers no longer fill in a saved email and password in the client ID and client secret boxes.
- Amazon connection checks the values before sending: the refresh token must start with Atzr|, the client ID with amzn1.application-oa2-client. and the secret with amzn1.oa2-cs.
- Clearer Amazon sign-in errors: says whether Amazon rejected the app credentials or the refresh token (for example a sandbox token).

## 1.8.1 (18 Nov 2026)

- Connections: logos for Amazon, Flipkart, Meesho, Myntra, AJIO, Nykaa, FirstCry, JioMart, Tata CLiQ, Snapdeal, Blinkit, Zepto, Swiggy Instamart and BigBasket (web/public/logos). Other platforms keep their letter tiles until a logo is added.

## 1.8.0 (18 Nov 2026)

- Copilot and the AI agents can run on DeepSeek. Set `DEEPSEEK_API_KEY` on the server (model `deepseek-flash`; change with `AI_MODEL`). If both a Claude and a DeepSeek key are set, Claude is used unless `AI_PROVIDER=deepseek`.

## 1.7.2 (18 Nov 2026)

- The dark icon bar and the menu beside it stay in place while the page scrolls. A long menu scrolls on its own.

## 1.7.1 (18 Nov 2026)

- The app is now called Pulse Navigator everywhere it shows a name: browser tab, loading screen, sign-in and sign-up, invites, Copilot, messages, the Razorpay checkout and wallet invoices.

## 1.7.0 (18 Nov 2026)

- Profit and loss: new "Product costs" section. For each product enter raw material, packaging and marketing cost per unit. Bundles: pick the products in the bundle with quantities, plus the bundle's own packaging, raw material and marketing. A bundle's cost adds up its products' costs (from this section, or Product master when a product has none here).
- These costs replace the Product master cost for that SKU everywhere, so Profit after COGS and Profit by SKU use them. The Expenses list splits product cost into raw material, packaging, marketing and other.
- The "Edit costs" button on Profit and loss is now "Product costs" and jumps to the new section.
- New table `cost_sheets` (migration 007) and API: PUT /api/costs (add or update by SKU), DELETE /api/costs/:id. Included in /api/data as costSheets.

## 1.6.0 (18 Nov 2026)

- Profit and loss: new "Your expenses" section to enter expenses by hand (date, category, note, amount). Entries can repeat every month. They are added to the expenses list, the "where each rupee goes" bar and profit, grouped by category. Members and admins can add and delete; viewers see them.
- New table `expenses` (migration 006) and API: POST /api/expenses, DELETE /api/expenses/:id. Expenses are included in /api/data.

## 1.5.1 (18 Nov 2026)

- Deals and promotions: Shopify products are listed only when they sell below their MRP (compare-at price) and sold in the last 30 days, shown as "Shopify: N% off MRP". Stores that keep an MRP on every product no longer list every product as a deal.

## 1.5.0 (18 Nov 2026)

- Shopify data now flows into every Sales, Inventory and Business page, alongside Amazon:
  - **Sales:** Shipped orders, Cancellations, Returns (Shopify refunds), Sales analysis, Sales projection and the Overview count Shopify orders, units and revenue. A product sold on both channels is added up on the same row.
  - **Coupons:** Shopify discount codes, with orders, discount given and sales.
  - **Deals and promotions:** Shopify products on sale (price below the compare-at price), with units and revenue in the last 30 days.
  - **Repeat purchase:** Shopify repeat customers per product over the last 12 months.
  - **Inventory dashboard, Inventory projection, Product master:** Shopify products with price, cost and stock (stock counts as own warehouse). For a SKU also on Amazon, Amazon details are kept and Shopify fills in missing cost or stock.
  - **Standard report, Weekly comparison, Time sheet:** include Shopify orders.
  - **Profit and loss:** Shopify sales shown separately, with payment gateway fees estimated at 2% (Amazon fees unchanged).
- States from Shopify (province codes such as KA) are shown by name, so they combine with Amazon states.
- Variants without a SKU appear as SHOP-<variant number>.
- Shopify refunds are dated when the order last changed, because Shopify's refund date is not stored per item.
- Top bar shows "Data to <date>" for Shopify-only brands.

## 1.4.0 (18 Nov 2026)

- New page **Analytics › Sales › All orders**: every Amazon and Shopify order in one list, newest first. Filter by channel, status (open, shipped, cancelled, returned or refunded), period or custom dates (Indian time), and search by order number, SKU, product, city or state. 50 orders per page.
- Totals for the filtered orders: orders, units, sales (excluding cancelled and returned), open, cancelled and returned.
- **View** opens an order's items: prices, tax, shipping and promotions for Amazon (with any returns); line items, discounts, totals, payment and refunds for Shopify.
- **Download CSV** exports every order that matches the filters (up to 100,000).
- The old **Account › Amazon and Shopify** page is removed. Amazon and Shopify are set up from their tiles under **Connections**; old links go to Connections. The Account icon now opens Upload reports.

## 1.3.0 (18 Nov 2026)

- New **Connections** menu in the left bar: 32 platforms in one place, grouped as Indian marketplaces, quick commerce, your own store, global marketplaces, shipping and order management, and custom connections. Search by name.
- Amazon and Shopify are marked "Live sync" and open their existing connection page (now called **Account › Amazon and Shopify**).
- Every other platform has its own page to save API credentials (stored encrypted, never shown again in full). "Test connection" checks them against the platform's API for WooCommerce, Flipkart, BigCommerce, Adobe Commerce (Magento), Shiprocket and outgoing webhooks.
- Every connection gets its own webhook address. WooCommerce signatures are verified; other platforms can sign with the connection's signing secret (header X-Pulse-Signature). Events are listed under Connections › Webhook events.
- Incoming webhook (any system) and outgoing webhook (Pulse sends signed events to your URL).
- Logos: add official logo files as web/public/logos/<platform>.svg; until then each platform shows a lettermark.

## 1.2.0 (18 Nov 2026)

- Shopify connection (Account › Connections). Connect with a Shopify Dev Dashboard app's client ID and secret (client credentials grant, token renewed every 24 hours), or an older custom app's `shpat_` token. Read only.
- Syncs every few hours: orders with line items, discounts, shipping, tax, refunds, cancellations and COD or prepaid; all product variants with price, MRP, cost and stock. First sync goes back a year (needs `read_all_orders`, otherwise 60 days); later syncs fetch only changed orders.
- New page Analytics › Own store › Shopify store: net sales, orders, average order, COD share, daily sales, top products, payment mix, discount codes, orders by state, repeat customers, products with days of stock, recent orders.
- Shopify SKUs that match Amazon SKUs are linked in the product master.
- "Amazon connections" renamed "Connections" (renamed "Amazon and Shopify" in 1.3.0).

## 1.1.1 (18 Nov 2026)

- Fixed "Request failed (502)" when signing in after the app had been idle: Render's free server sleeps after 15 minutes, and requests failed while it woke up.
- The Cloudflare Worker now pings the server every 10 minutes so it stays awake, and waits up to 90 seconds (retrying) if it is still waking.
- If the server is starting up, the app now says so instead of showing an error code.

## 1.1.0 (18 Nov 2026)

- Left menu: each icon now shows its name underneath (Copilot, AI agents, Analytics, Ads, Account), replacing the hover pop-up that covered the side menu.
- Version number and update date shown at the bottom of the side menu, and returned by `/healthz`.

## 1.0.0 (18 Nov 2026)

- First live release at www.dumbledo.com/pulse-navigator.
- App server on Render (free plan), database on Supabase (Mumbai), Cloudflare Worker serving the `/pulse-navigator` path; the rest of www.dumbledo.com stays on Shopify.
- App works under a path prefix (relative links, cookies scoped to `/pulse-navigator`).
