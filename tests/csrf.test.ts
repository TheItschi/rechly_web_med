import test from "node:test";
import assert from "node:assert/strict";
import { csrfRejected } from "../src/proxy";

const req = (method: string, path: string, headers: Record<string, string> = {}) => ({
    method,
    nextUrl: { pathname: path },
    headers: new Headers({ host: "192.168.178.20:3020", ...headers }),
});

test("CSRF: cross-site mutations on the LAN install are rejected", () => {
    // Same origin (the app itself)
    assert.equal(csrfRejected(req("POST", "/api/invoices", { origin: "http://192.168.178.20:3020", "sec-fetch-site": "same-origin" })), false);
    // Any other website opened in the practice browser
    assert.equal(csrfRejected(req("DELETE", "/api/invoices/x", { origin: "https://evil.example", "sec-fetch-site": "cross-site" })), true);
    assert.equal(csrfRejected(req("POST", "/api/clients", { origin: "https://evil.example" })), true);
    assert.equal(csrfRejected(req("POST", "/api/clients", { origin: "null" })), true);
    // Reads, non-API paths, scripts without Origin and bearer-secret routes pass
    assert.equal(csrfRejected(req("GET", "/api/invoices", { "sec-fetch-site": "cross-site" })), false);
    assert.equal(csrfRejected(req("POST", "/dashboard", { origin: "https://evil.example" })), false);
    assert.equal(csrfRejected(req("POST", "/api/invoices")), false);
    assert.equal(csrfRejected(req("POST", "/api/admin/setup-collections", { origin: "https://evil.example" })), false);
});
