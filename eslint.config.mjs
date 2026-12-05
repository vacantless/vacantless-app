import { defineConfig, globalIgnores } from "eslint/config";
import nextCoreWebVitals from "eslint-config-next/core-web-vitals";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export default defineConfig([
    // S863: folders and iCloud "name 2" copies that are not part of the app
    // (untracked; they exist only on a local Mac, never in CI).
    globalIgnores(["_to_delete/**", "_to_delete_*/**", "**/* [0-9].*"]),
    {
        extends: [...nextCoreWebVitals],
    },
]);