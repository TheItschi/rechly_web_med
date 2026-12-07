import { NextResponse, type NextRequest } from "next/server";

/**
 * CSRF guard for API mutations (ported from upstream, without the booking
 * subdomain routing). Especially relevant for the desktop/LAN install, which
 * has no login: without this check any website opened in the practice
 * browser could send POST/PUT/DELETE requests to the Rechly server in the LAN.
 *
 * Rejects cross-site browser requests (`Sec-Fetch-Site: cross-site` or an
 * Origin whose host differs from Host). Requests without an Origin header
 * (curl, scripts, server-to-server) are not browser CSRF vectors and pass.
 */
const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Routes authenticated by a bearer secret instead of the session cookie. */
const CSRF_EXEMPT = ["/api/cleanup-guests", "/api/admin/", "/api/public/"];

export function csrfRejected(request: Pick<NextRequest, "method" | "headers"> & { nextUrl: { pathname: string } }): boolean {
    const path = request.nextUrl.pathname;
    if (!path.startsWith("/api/")) return false;
    if (!MUTATING_METHODS.has(request.method)) return false;
    if (CSRF_EXEMPT.some((prefix) => path.startsWith(prefix))) return false;

    if (request.headers.get("sec-fetch-site") === "cross-site") return true;

    const origin = request.headers.get("origin");
    if (!origin) return false;
    try {
        return new URL(origin).host !== (request.headers.get("host") ?? "");
    } catch {
        return true;
    }
}

export function proxy(request: NextRequest) {
    if (csrfRejected(request)) {
        return NextResponse.json({ error: "Request origin not allowed." }, { status: 403 });
    }
    return NextResponse.next();
}

export const config = {
    matcher: ["/api/:path*"],
};
