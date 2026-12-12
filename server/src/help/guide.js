// What the Help assistant knows about Pulse Navigator. Each "## " section is also used on its own for the
// keyword answers given when no AI key is set. Keep it true to the product: update it when features change.
export const PAGES = [
  ["copilot", "Copilot › Chat"], ["agents", "AI agents › All agents"], ["agents-history", "AI agents › Run history"],
  ["analytics-home", "Analytics › Overview"], ["analytics-shipped", "Analytics › Shipped orders"], ["analytics-cancelled", "Analytics › Cancellations"], ["analytics-returns", "Analytics › Returns"],
  ["analytics-coupons", "Analytics › Coupons"], ["analytics-promotions", "Analytics › Deals and promotions"], ["analytics-analysis", "Analytics › Sales analysis"], ["analytics-projection", "Analytics › Sales projection"],
  ["analytics-repeat", "Analytics › Repeat purchase"], ["analytics-inventory", "Analytics › Inventory dashboard"], ["analytics-invproj", "Analytics › Inventory projection"], ["analytics-suppressed", "Analytics › Suppressed listings"],
  ["analytics-pim", "Analytics › Product master"], ["analytics-standard", "Analytics › Standard report"], ["analytics-weekly", "Analytics › Weekly comparison"], ["analytics-timesheet", "Analytics › Time sheet"],
  ["analytics-pnl", "Analytics › Profit and loss"], ["analytics-roi", "Analytics › Marketing ROI"], ["analytics-shopify", "Analytics › Shopify store"],
  ["orders", "Orders › All orders"], ["orders-shipments", "Orders › Shipments"], ["orders-metrics", "Orders › Metrics (couriers)"],
  ["ads-overview", "Ads › Ads overview"], ["ads-campaigns", "Ads › Campaign manager"], ["ads-reports", "Ads › Reports"], ["ads-tracker", "Ads › Performance tracker"], ["ads-dayparting", "Ads › Dayparting"], ["ads-bids", "Ads › Bid analysis"], ["ads-keywords", "Ads › Keyword intelligence"], ["ads-channels", "Ads › All ad channels"], ["ads-meta", "Ads › Meta Ads"], ["ads-google", "Ads › Google Ads"], ["account-security", "Account › Security"], ["ads-competitors", "Ads › Competitor analysis"], ["ads-negatives", "Ads › Negative targeting"], ["ads-kwanalysis", "Ads › Keyword analysis"],
  ["connections", "Connections › All platforms"], ["connections-events", "Connections › Webhook events"],
  ["connections-amazon", "Connections › Amazon"], ["connections-shopify", "Connections › Shopify"], ["connections-meta_ads", "Connections › Meta Ads"], ["connections-google_ads", "Connections › Google Ads"],
  ["connections-ga4", "Connections › Google Analytics 4"], ["connections-razorpay", "Connections › Razorpay"], ["connections-velocity", "Connections › Velocity Shipping"], ["connections-justshyp", "Connections › JustShyp"],
  ["connections-shiprocket", "Connections › Shiprocket"], ["connections-woocommerce", "Connections › WooCommerce"], ["connections-flipkart", "Connections › Flipkart"],
  ["account-data", "Account › Upload reports"], ["account-wallet", "Account › Wallet and invoices"], ["account-memory", "Account › Copilot memory"], ["account-settings", "Account › Brand and team"]
];

export const GUIDE = `
## Getting around
The dark bar on the far left has the main sections: Copilot, AI agents, Analytics, Orders, Ads, Connections and Account. Each opens its own menu next to it. The bar and the menu stay in place while you scroll; a long menu scrolls on its own. At the top: the brand picker (switch between brands you have access to), "Data to <date>" (how fresh your data is), language, the wallet balance with Add money, and notifications. The version number and update date are at the bottom of the menu. The moon button switches dark and light mode. The round "?" button at the bottom right opens this help chat on every page.

## Getting data in
There are two ways: connect a platform under Connections (data then updates by itself), or upload Amazon reports under Account › Upload reports. Uploads accept: All Orders report, FBA inventory report, All Listings report, Category listings report, FBA customer returns report, Seller-fulfilled returns report, Suppressed listings, Business Reports (by child item and by date), Amazon Ads reports (search term, placement, advertised product, campaign, targeting) and the Payments date range transaction report (gives exact Amazon fees for Profit and loss). "Try with sample data" fills a new brand with demo data. Shopify syncs every few hours once connected.

## Connections overview
Connections › All platforms lists 32 platforms by category: Indian marketplaces, quick commerce, your own store, global marketplaces, shipping and order management, ads and analytics, payments, custom connections. Each tile shows how it connects: Live (full sync), API (credentials checked against the platform), Keys (saved securely), Partner (needs the platform's partner programme) or Webhook. Open a tile, fill in the fields and click Save and test. Secrets are stored encrypted; a saved secret shows as "Saved (••••)" and stays if you leave the box blank. Every connection also gets its own webhook address and signing secret; incoming events are listed under Connections › Webhook events. "Get a new address and secret" replaces a leaked one. Only owners and admins can change connections.

## Connect Amazon (Seller Central)
Connections › Amazon. Register as a private developer in Seller Central (Apps and Services › Develop Apps), create an app and click Authorize to get a production refresh token (starts with Atzr|). Paste it with the app's LWA client ID (starts with amzn1.application-oa2-client.) and LWA client secret (starts with amzn1.oa2-cs.). Sandbox tokens from the Solution Provider Portal's Sandbox Testing page do not work. If your browser fills in an email or password in those boxes, clear them: Pulse Navigator warns when the format is wrong. "Client authentication failed" means the client ID or secret is wrong; "invalid_grant" means the refresh token is wrong, from another app, or a sandbox token. Amazon Ads is a separate block on the same page.

## Connect Shopify
Connections › Shopify. Once connected it pulls orders, refunds, discount codes, products, prices, costs and stock every few hours, plus each order's traffic source (UTM tags saved by the checkout, or the referring site). Shopify data shows on every Sales, Inventory and Business page, on Analytics › Shopify store, All orders and Marketing ROI.

## Connect Meta Ads
Connections › Meta Ads. You need the ad account ID (Ads Manager, top left, or Business Settings › Accounts › Ad accounts; with or without act_) and an access token with ads_read. Best is a System User token that never expires: create a Meta app (use case "Create & manage ads with Marketing API") in the business portfolio that owns the ad account; Business Settings › Users › System users › Add; Assign assets: the app (Manage app) and the ad account (View performance is enough); Generate token, choose the app, expiry Never, tick ads_read. "No permissions available" when generating the token means the system user has no access to the app yet. Pulls daily spend, clicks and Meta-reported purchases per campaign: 90 days on connecting, then every few hours; Sync now on the page. For exact matching with Shopify orders, set every ad's URL parameters to utm_source=facebook&utm_medium=paid&utm_campaign={{campaign.id}}&utm_content={{ad.id}}.

## Connect Google Ads
Connections › Google Ads. Google retired developer tokens in September 2026; access now comes from a Google Cloud project. In Google Cloud console: create a project, enable the Google Ads API, and on the Google Ads API overview page apply for Explorer access (usually approved in minutes; billing may need to be on). In Google Auth Platform: fill in Branding (app name, support email, home page, privacy policy, terms), Audience External, then Publish app (in Testing the sign-in stops working after 7 days). Create an OAuth client of type Web application with the redirect address shown on the Google Ads connection page. In Pulse Navigator enter the customer ID (10 digits, top right in Google Ads), client ID and client secret, Save and test, then Sign in with Google and go past the "unverified app" warning (Advanced › Go to Pulse Navigator). Manager account ID is only needed if you sign in through a manager account. If Google Ads shows 0 conversions, conversion tracking isn't set up: install Shopify's Google & YouTube app.

## Connect Google Analytics 4
Connections › Google Analytics 4. Property ID is a number (GA4 › Admin › Property details), not the G-XXXX measurement ID. In Google Cloud create a service account, enable the Google Analytics Data API, add a JSON key, and paste the whole JSON. Add the service account's email as a Viewer in GA4 › Admin › Property access management. Adds sessions and conversion rate per channel to Marketing ROI.

## Connect Razorpay
Connections › Razorpay (under Payments). Razorpay Dashboard › Account & Settings › API Keys › Generate key: key ID starts with rzp_live_, the secret is shown once. Pulls every payment with its exact fee and GST, refunds and settlements; Profit and loss then uses real gateway fees instead of the 2% estimate. Optional webhook: Account & Settings › Webhooks, paste the webhook address, tick payment.captured, payment.failed, refund.processed and settlement.processed, choose a secret and put the same secret in Webhook secret.

## Shipping partners (Velocity, JustShyp, Shiprocket, Delhivery)
Connect under Connections (Shipping and order management). Velocity: API key from the Velocity dashboard (Settings › API Keys) or the API username and password; for live updates add the webhook address in Velocity Settings › Webhooks with authentication "API Key" and paste the connection's signing secret. Velocity's page has Live shipments (counts for pickup pending, in transit, out for delivery, delivered, NDR, RTO, returns, late) and Track shipments by AWB. All partners feed Orders › Shipments (every shipment, status and cost) and Orders › Metrics (courier performance).

## Orders
Orders › All orders lists every Amazon and Shopify order with filters (channel, status, dates), search, totals, order details and CSV download. Orders › Shipments and Orders › Metrics cover shipping partners.

## Analytics pages
Overview: headline sales, revenue chart and account health. Sales: Shipped orders, Cancellations, Returns, Coupons, Deals and promotions, Sales analysis, Sales projection, Repeat purchase. Inventory: Inventory dashboard, Inventory projection (days of stock left), Suppressed listings (Amazon only), Product master (products, prices, costs; edit cost here). Business: Standard report, Weekly comparison, Time sheet (sales by hour and weekday), Profit and loss, Marketing ROI. Own store: Shopify store. Most pages use the last 30 days unless they have a period picker. "Data to <date>" at the top shows the latest day with data.

## Profit and loss
Analytics › Profit and loss shows the last 30 days: income (Amazon and Shopify sales), expenses (Amazon fees, payment gateway fees, advertising, product cost, your own expenses), payout, profit after product cost, a bar of where each rupee goes, and profit by SKU. Amazon fees are exact when the Payments transaction report is uploaded, otherwise estimated. Shopify gateway fees are estimated at 2% until Razorpay is connected. "Product costs" section: per product enter raw material, packaging and marketing cost per unit; for a bundle choose the products and quantities plus the bundle's own costs, and the bundle's cost is worked out. These costs replace Product master cost everywhere. "Your expenses": add rent, salaries, packaging, ad spend etc. by date, category and amount; tick "Repeats every month" for monthly costs; they are included in expenses and profit. Categories Meta ads, Google ads and Other ads count as ad spend in Marketing ROI.

## Marketing ROI
Analytics › Marketing ROI (period 7 days to a year). Marketing spend (Meta Ads API, Google Ads API, Amazon Ads reports and ad spend entered as expenses; expenses for a platform are ignored once its API is connected, so nothing is counted twice). Sales per ₹1 spent (MER) = all sales ÷ all marketing spend. ROAS = channel sales ÷ channel spend. ROI after product cost = (sales × gross margin − spend) ÷ spend, gross margin from product costs. Break-even ROAS = 1 ÷ gross margin: below it ads lose money. Cost per new customer = spend ÷ new Shopify customers. By channel table: Meta ads, Google ads, Amazon ads, organic social, organic search, email/SMS/WhatsApp, other websites, direct and unknown, Amazon organic; with GA4, sessions and conversion rate. Meta and Google campaign tables compare what the platform reports with the Shopify orders that carry the campaign ID in utm_campaign. "Where Shopify orders come from" shows how many orders have a known source.

## Ads (Amazon)
Ads › Ads overview (insights and alerts), Campaign manager (pause, enable, change budgets, sent back to Amazon when Amazon Ads is connected), Reports, Performance tracker, Dayparting (results by hour), Bid analysis, Keyword intelligence. Data comes from Amazon Ads (connected) or uploaded Amazon Ads reports.

## Meta Ads and Google Ads pages
Ads menu › Meta and Google. All ad channels: Amazon, Meta and Google spend side by side (total spend vs the period before, share of spend, spend by day, and per channel impressions, clicks, CTR, CPC, orders, platform-reported sales, ROAS as the platform reports it and ROAS from sales you can see: Amazon ads sales plus Shopify orders carrying Meta or Google UTM tags). Meta Ads and Google Ads pages: spend, impressions (with CPM), clicks, click-through rate, cost per click, purchases or conversions, cost per purchase, platform-reported sales and ROAS, ROAS on your store's Shopify sales, a by-day chart and a campaign table (CSV copy) with the Shopify orders whose utm_campaign is the campaign ID. Period picker: 7 to 90 days. Sync now refreshes from the API. The platform usually reports more sales than your store sees because it counts view-throughs and purchases days after a click; UTM tags on every ad make the store numbers match campaigns.

## Account security
Account › Security. Two-step verification: password plus a 6-digit code from an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password); set up with a setup key, 8 one-time recovery codes for a lost phone; turning it on signs out other devices. Change password (12+ characters, common passwords refused; signs out other devices). Signed-in devices with sign-out per device or all others; sessions end after 72 hours of no use. Recent sign-in activity, including wrong passwords and codes. After 5 wrong passwords an account is locked for 15 minutes. Pulse Navigator only lives at www.dumbledo.com/pulse-navigator and never asks for passwords or codes by phone, email or WhatsApp. Connected-app keys and authenticator secrets are encrypted with AES-256-GCM.

## Competitor analysis, negative targeting and keyword analysis
Ads menu › Competitors. Built from Amazon Ads search terms (Amazon Ads API or the uploaded Sponsored Products search term report) and Google Ads search terms (pulled with each Google Ads sync; Search campaigns only, Performance Max doesn't share search terms), plus Amazon market data from Seller Central (SP-API).
Competitor analysis: where ad spend goes (your brand, generic, competitor brand and competitor product page searches); competitor ASINs your ads showed on with clicks, orders, spend, ACoS and a verdict (target it, negate, costly, watching), with one-click Negate; brands behind those ASINs; Brands you watch, where you add competitor brand names, competitor ASINs and your own brand words (your brand defaults to the first word of your brand name and is never suggested as a negative); Page one on Amazon for your top generic keywords (share of page one by brand, your position); Who competes on your listings (buy box owner, other sellers, lowest price). Refresh Amazon data looks these up from SP-API and takes a minute or two.
Negative targeting: suggested negatives — search terms with clicks and no orders (default 10+ clicks, change the threshold), terms with ACoS over twice your target, words that keep appearing in non-converting searches (phrase negatives), and competitor ASINs (negative product targets). Select and Add puts them on the campaigns where the money was spent. Your negatives can be removed and downloaded as an Amazon bulk file or a Google Ads Editor file to apply to live campaigns; Pulse Navigator doesn't change live campaigns automatically.
Keyword analysis: totals, search types, words per search, words and phrases (1, 2 and 3 word n-grams), every search term with CTR, conversion, CPC, ACoS and next step (harvest as exact, make negative, bid down, bid up), match types, and keyword gaps between Amazon and Google. Filter by platform and period (7 to 90 days).

## Copilot and AI agents
Copilot › Chat answers questions about your own data (sales, stock, ads) and remembers facts you save under Account › Copilot memory. It's free to use. AI agents › All agents are paid per run from the wallet: Listing optimizer (₹20), AI listing creator (₹75), Keyword intelligence (₹5), A+ content creator, Lifestyle image creator, Infographic creator, Banner creator (₹15 each), Colour variant creator and Background remover (₹10), Product video creator (₹75). If a run fails the money is refunded. Run history lists past runs. This help chat is for how to use the platform; Copilot is for questions about your business data.

## Wallet, brand and team
Account › Wallet and invoices: add money (Razorpay checkout), balance, ledger and invoices; the wallet pays for AI agent runs. Account › Brand and team: brand details, invite teammates and set roles. Roles: owner and admin can change connections and settings; member can add expenses, product costs and run syncs; viewer can only look. Switch brands with the brand picker at the top.

## Troubleshooting
"Pulse Navigator is starting up. Please try again in a minute": the server was waking up; wait a few seconds and retry. A connection says "Needs attention": open it, read the message under Status, fix the credentials and Save and test again. Numbers look empty: check "Data to <date>" at the top and whether the platform is connected or reports uploaded. Shopify orders show no source: they get one on the next Shopify sync. Google "unverified app" warning is expected for your own app: Advanced › Go to Pulse Navigator. Sync now on a connection page pulls fresh data immediately.
`;

// Page each guide section is about, linked under keyword answers
const SECTION_PAGE = { "Getting data in": ["account-data", "Upload reports"], "Connections overview": ["connections", "Connections"], "Connect Amazon (Seller Central)": ["connections-amazon", "Amazon connection"],
  "Connect Shopify": ["connections-shopify", "Shopify connection"], "Connect Meta Ads": ["connections-meta_ads", "Meta Ads connection"], "Connect Google Ads": ["connections-google_ads", "Google Ads connection"],
  "Connect Google Analytics 4": ["connections-ga4", "GA4 connection"], "Connect Razorpay": ["connections-razorpay", "Razorpay connection"], "Shipping partners (Velocity, JustShyp, Shiprocket, Delhivery)": ["orders-shipments", "Shipments"],
  "Orders": ["orders", "All orders"], "Analytics pages": ["analytics-home", "Analytics overview"], "Profit and loss": ["analytics-pnl", "Profit and loss"], "Marketing ROI": ["analytics-roi", "Marketing ROI"],
  "Ads (Amazon)": ["ads-overview", "Ads overview"], "Meta Ads and Google Ads pages": ["ads-channels", "All ad channels"], "Competitor analysis, negative targeting and keyword analysis": ["ads-competitors", "Competitor analysis"], "Account security": ["account-security", "Security"], "Copilot and AI agents": ["agents", "AI agents"], "Wallet, brand and team": ["account-settings", "Brand and team"] };
export const sectionLink = title => SECTION_PAGE[title] || null;
const SECTIONS = GUIDE.split(/\n## /).map(s => s.trim()).filter(Boolean).map(s => { const i = s.indexOf("\n"); return { title: s.slice(0, i).trim(), body: s.slice(i + 1).trim() }; });
const STOP = new Set("a an the to of in on for and or is it i my me how do does can what where why when which with this that be are you your from at by as get see show".split(" "));
const words = t => String(t).toLowerCase().match(/[a-z0-9₹%]+/g)?.filter(w => w.length > 1 && !STOP.has(w)) || [];

// Answer without AI: the guide section that shares the most words with the question
export function keywordAnswer(question) {
  const q = words(question);
  if (!q.length) return null;
  let best = null, bestScore = 0;
  for (const s of SECTIONS) {
    const title = words(s.title), body = words(s.body);
    let score = 0;
    for (const w of q) { if (title.includes(w)) score += 3; score += Math.min(3, body.filter(b => b === w || (w.length > 4 && b.startsWith(w.slice(0, -1)))).length); }
    if (score > bestScore) { best = s; bestScore = score; }
  }
  return bestScore >= 2 ? best : null;
}
