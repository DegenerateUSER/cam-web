/**
 * Telegram login alert utility.
 * Sends a notification to a Telegram chat whenever a successful login occurs.
 * Requires TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in environment variables.
 */

/**
 * fetch() with a manual timeout — works on all Node.js versions.
 * @param {string} url
 * @param {object} options
 * @param {number} timeoutMs
 */
function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...options, signal: controller.signal }).finally(() =>
    clearTimeout(timer)
  );
}

/**
 * Fetches approximate geolocation for a given IP address.
 * Uses the free ip-api.com service (no API key required).
 * @param {string} ip
 * @returns {Promise<{city: string, region: string, country: string, isp: string}|null>}
 */
async function getIpLocation(ip) {
  try {
    // Skip lookup for local/private IPs
    if (
      !ip ||
      ip === "::1" ||
      ip === "127.0.0.1" ||
      ip.startsWith("192.168.") ||
      ip.startsWith("10.") ||
      ip.startsWith("172.")
    ) {
      return { city: "Local Network", region: "", country: "", isp: "" };
    }

    const res = await fetchWithTimeout(
      `http://ip-api.com/json/${ip}?fields=status,city,regionName,country,isp`,
      {},
      4000
    );

    if (!res.ok) return null;

    const data = await res.json();
    if (data.status !== "success") return null;

    return {
      city: data.city || "Unknown",
      region: data.regionName || "",
      country: data.country || "",
      isp: data.isp || "",
    };
  } catch {
    return null;
  }
}

/**
 * Extracts the real client IP from the request headers.
 * Handles reverse proxies (Vercel, Nginx, Cloudflare, etc.).
 * @param {Request} request
 * @returns {string}
 */
function getClientIp(request) {
  const headers = request.headers;

  // Priority order for IP detection behind proxies
  const candidates = [
    headers.get("cf-connecting-ip"),       // Cloudflare
    headers.get("x-real-ip"),              // Nginx
    headers.get("x-forwarded-for"),        // Standard proxy header (may be comma-separated)
    headers.get("x-client-ip"),
    headers.get("forwarded"),
  ];

  for (const candidate of candidates) {
    if (candidate) {
      // x-forwarded-for can be "ip1, ip2, ip3" — take the first (original client)
      const ip = candidate.split(",")[0].trim();
      if (ip) return ip;
    }
  }

  return "Unknown";
}

/**
 * Sends a Telegram message via the Bot API.
 * @param {string} message - HTML-formatted message text
 * @returns {Promise<void>}
 */
async function sendTelegramMessage(message) {
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;

  if (!botToken || !chatId) {
    console.warn("[Telegram] TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID not set. Skipping notification.");
    return;
  }

  try {
    const res = await fetchWithTimeout(
      `https://api.telegram.org/bot${botToken}/sendMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          text: message,
          parse_mode: "HTML",
        }),
      },
      6000
    );

    if (!res.ok) {
      const err = await res.text();
      console.error("[Telegram] Failed to send message:", err);
    }
  } catch (err) {
    console.error("[Telegram] Error sending notification:", err.message);
  }
}

/**
 * Main function: extracts IP, fetches location, sends Telegram alert.
 * This is a fire-and-forget call — it does NOT block the login response.
 *
 * @param {Request} request - The incoming Next.js request object
 * @param {string} username - The username that logged in
 * @param {string} location - The location/site they logged into
 */
export async function sendLoginAlert(request, username, location) {
  try {
    const ip = getClientIp(request);
    const now = new Date();

    // Format date as dd/mm/yyyy hh:mm (en-GB locale)
    const dateStr = now.toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
    const timeStr = now.toLocaleTimeString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Asia/Kolkata",
    });

    // Fetch geo in parallel with message prep
    const geo = await getIpLocation(ip);

    let locationLine = "📍 Location: Unknown";
    if (geo) {
      const parts = [geo.city, geo.region, geo.country].filter(Boolean);
      locationLine = `📍 Location: ${parts.join(", ") || "Unknown"}`;
      if (geo.isp) locationLine += `\n🌐 ISP: ${geo.isp}`;
    }

    const message =
      `🔐 <b>Login Alert — Cam Portal</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `👤 User: <code>${username}</code>\n` +
      `🏢 Site: <b>${location}</b>\n` +
      `🖥️ IP: <code>${ip}</code>\n` +
      locationLine + `\n` +
      `🕐 Time: ${dateStr} ${timeStr} IST`;

    await sendTelegramMessage(message);
  } catch (err) {
    // Never let notification errors affect login flow
    console.error("[Telegram] Unexpected error in sendLoginAlert:", err.message);
  }
}
