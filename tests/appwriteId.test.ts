import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { isAppwriteId } from "../src/lib/server/appwriteId";

test("isAppwriteId: Appwrite ids and desktop UUIDs pass, everything else fails", () => {
    for (const ok of ["6afb114e0011fb84fdcb", "0b9a8e7c-1d2f-4a3b-9c8d-7e6f5a4b3c2d", "a", "abc.def_1-2"]) {
        assert.equal(isAppwriteId(ok), true, ok);
    }
    for (const bad of ["", "../users", "a/b", "_start", "-x", "x".repeat(37), "id?x=1", "a b", 42, null, undefined, {}]) {
        assert.equal(isAppwriteId(bad), false, String(bad));
    }
});

/** Guard: every handler of an [id] route checks the id right after reading it. */
test("every [id] route checks the id before backend calls", () => {
    const routes: string[] = [];
    const walk = (dir: string) => {
        for (const name of readdirSync(dir)) {
            const path = join(dir, name);
            if (statSync(path).isDirectory()) walk(path);
            else if (name === "route.ts" && path.includes("[id]")) routes.push(path);
        }
    };
    walk(join(__dirname, "..", "src", "app", "api"));
    assert.ok(routes.length > 10);
    for (const route of routes) {
        const source = readFileSync(route, "utf8");
        const reads = source.match(/const \{ id \} = await params;/g)?.length ?? 0;
        const checks = source.match(/const \{ id \} = await params;\s*\n\s*if \(!isAppwriteId\(id\)\)/g)?.length ?? 0;
        assert.equal(checks, reads, `${route}: ${reads - checks} unchecked id(s)`);
    }
});
