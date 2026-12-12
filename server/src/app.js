import { VERSION, RELEASED } from "./version.js";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import multipart from "@fastify/multipart";
import fstatic from "@fastify/static";
import { ZodError } from "zod";
import { config } from "./config.js";
import { HttpError } from "./lib/auth.js";
import authRoutes from "./routes/auth.js";
import dataRoutes from "./routes/data.js";
import importRoutes from "./routes/imports.js";
import adsRoutes from "./routes/ads.js";
import aiRoutes from "./routes/ai.js";
import walletRoutes from "./routes/wallet.js";
import connectionRoutes from "./routes/connections.js";
import shopifyRoutes from "./routes/shopify.js";
import integrationRoutes from "./routes/integrations.js";
import orderRoutes from "./routes/orders.js";
import shippingRoutes from "./routes/shipping.js";
import expenseRoutes from "./routes/expenses.js";
import costRoutes from "./routes/costs.js";
import roiRoutes from "./routes/roi.js";
import helpRoutes from "./routes/help.js";
import adsPlatformRoutes from "./routes/ads-platforms.js";
import competitorRoutes from "./routes/competitors.js";

const webDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "web", "public");

export async function buildApp({ logger = true } = {}) {
  const app = Fastify({ logger: logger && { level: config.isProd ? "info" : "warn" }, trustProxy: true, bodyLimit: 2 * 1024 * 1024 });

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "https://checkout.razorpay.com"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com"],
        imgSrc: ["'self'", "data:", "blob:"],
        connectSrc: ["'self'", "https://api.razorpay.com", "https://lumberjack.razorpay.com"],
        frameSrc: ["https://api.razorpay.com", "https://checkout.razorpay.com"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],        // no other site can show Pulse inside a frame (clickjacking)
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        upgradeInsecureRequests: config.isProd ? [] : null
      }
    },
    crossOriginEmbedderPolicy: false,
    frameguard: { action: "deny" },
    hsts: { maxAge: 63072000, includeSubDomains: true, preload: true },
    referrerPolicy: { policy: "no-referrer" }
  });
  app.addHook("onSend", async (req, reply, payload) => {
    reply.header("Permissions-Policy", "camera=(), microphone=(), geolocation=(), usb=(), interest-cohort=()");
    if (req.url.startsWith("/api/")) reply.header("Cache-Control", "no-store");   // signed-in data is never cached by browsers or proxies
    return payload;
  });
  await app.register(cookie);
  await app.register(rateLimit, { global: true, max: 600, timeWindow: "1 minute" });
  await app.register(multipart, { limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 10 } });

  // Cross-site request protection: every state-changing API call must carry this header,
  // which a form on another site cannot set without a CORS preflight we never allow.
  app.addHook("onRequest", async req => {
    if (req.url.startsWith("/api/") && !["GET", "HEAD", "OPTIONS"].includes(req.method) && !req.url.startsWith("/api/webhooks/")) {
      if (req.headers["x-pulse"] !== "1") throw new HttpError(403, "Request blocked.", "csrf");
      // A browser always says which site a request came from; refuse ones from any site but this one.
      const origin = req.headers.origin;
      if (origin && origin !== "null") {
        let host = ""; try { host = new URL(origin).hostname; } catch { throw new HttpError(403, "Request blocked.", "origin"); }
        const own = [req.headers["x-forwarded-host"], req.headers.host].filter(Boolean).map(h => String(h).split(",")[0].trim().replace(/:\d+$/, ""));
        const allowed = [config.publicUrl, ...config.allowedOrigins].map(u => { try { return new URL(u).hostname; } catch { return ""; } });
        if (!own.includes(host) && !allowed.includes(host)) throw new HttpError(403, "Request blocked.", "origin");
      } else if (origin === "null") throw new HttpError(403, "Request blocked.", "origin");
    }
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) {
      const first = err.issues[0];
      return reply.status(400).send({ error: first?.message || "Some details are missing or invalid.", field: first?.path?.join(".") });
    }
    if (err instanceof HttpError) return reply.status(err.status).send({ error: err.message, code: err.code });
    if (err.statusCode === 429) return reply.status(429).send({ error: "Too many attempts. Wait a few minutes and try again." });
    if (err.code === "FST_REQ_FILE_TOO_LARGE") return reply.status(413).send({ error: `That file is over ${config.maxUploadMb} MB. Upload a shorter date range.` });
    if (err.statusCode && err.statusCode < 500) return reply.status(err.statusCode).send({ error: err.message });
    req.log.error(err);
    return reply.status(500).send({ error: "Something went wrong on our side. Try again; if it keeps happening, tell support what you were doing." });
  });

  app.get("/healthz", async () => ({ ok: true, version: VERSION, released: RELEASED }));
  await app.register(authRoutes);
  await app.register(dataRoutes);
  await app.register(importRoutes);
  await app.register(adsRoutes);
  await app.register(aiRoutes);
  await app.register(walletRoutes);
  await app.register(connectionRoutes);
  await app.register(shopifyRoutes);
  await app.register(integrationRoutes);
  await app.register(orderRoutes);
  await app.register(shippingRoutes);
  await app.register(expenseRoutes);
  await app.register(costRoutes);
  await app.register(roiRoutes);
  await app.register(helpRoutes);
  await app.register(adsPlatformRoutes);
  await app.register(competitorRoutes);

  await app.register(fstatic, { root: webDir, prefix: "/", index: ["index.html"], cacheControl: false });
  app.addHook("onSend", async (req, reply, payload) => {
    if (!req.url.startsWith("/api/") && !reply.hasHeader("cache-control")) reply.header("cache-control", /\.(js|css|svg|png)$/.test(req.url.split("?")[0]) ? "public, max-age=300" : "no-store");
    return payload;
  });
  app.setNotFoundHandler((req, reply) => req.url.startsWith("/api/") ? reply.status(404).send({ error: "Not found." }) : reply.sendFile("index.html"));
  return app;
}
